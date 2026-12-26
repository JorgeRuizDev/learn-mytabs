import { checkTabFile, maxTabBytes, supportedFormatList } from "./common.ts";

export async function readScoreForm(request: Request) {
    const limit = maxTabBytes + 65536;
    if (Number(request.headers.get("content-length")) > limit) throw new Error("Score upload too large");
    let size = 0;
    const stream = request.body?.pipeThrough(
        new TransformStream<Uint8Array, Uint8Array>({
            transform(chunk, controller) {
                size += chunk.length;
                if (size > limit) throw new Error("Score upload too large");
                controller.enqueue(chunk);
            },
        }),
    );
    return await new Response(stream, { headers: request.headers }).formData();
}

export async function readScoreUpload(file: File) {
    const ext = file.name.split(".").pop()?.toLowerCase() ?? "";
    if (!supportedFormatList.includes(ext)) throw new Error("Unsupported file format: " + ext);
    if (file.size > maxTabBytes) throw new Error("Score exceeds 16 MiB");
    const bytes = new Uint8Array(await file.arrayBuffer());
    checkTabFile(bytes, ext);
    const worker = new Worker(new URL("./score-worker.ts", import.meta.url).href, { type: "module" });
    let timer: ReturnType<typeof setTimeout>;
    try {
        await new Promise<void>((resolve, reject) => {
            timer = setTimeout(() => reject(new Error("Score inspection timed out")), 15000);
            worker.onmessage = ({ data }) => data ? reject(new Error("Invalid score: " + data)) : resolve();
            worker.onerror = () => reject(new Error("Score inspection failed"));
            worker.postMessage({ cmd: "mytabs.inspect", bytes, ext });
        });
    } finally {
        clearTimeout(timer!);
        worker.terminate();
    }
    return { bytes, ext };
}
