import * as path from "@std/path";

/** Marks a write that never got confirmed. Not a supported tab/audio extension, so scans ignore it. */
const TEMP_MARKER = ".partial-";

/**
 * Rename over an existing file. On Windows an antivirus or indexer can hold the
 * destination open for a moment, so give it a few chances.
 */
async function renameWithRetry(from: string, to: string): Promise<void> {
    for (let attempt = 0;; attempt++) {
        try {
            await Deno.rename(from, to);
            return;
        } catch (e) {
            const isBusy = e instanceof Deno.errors.PermissionDenied || e instanceof Deno.errors.Busy;
            if (!isBusy || attempt >= 5) {
                throw e;
            }
            await new Promise((resolve) => setTimeout(resolve, 20 * 2 ** attempt));
        }
    }
}

/**
 * Write a file so that an interruption leaves either the previous content or
 * the new one, never a mix (N02).
 *
 * The data goes to a temporary file in the same folder, is flushed to disk and
 * then takes the place of the destination in a single rename.
 */
export async function writeFileAtomic(filePath: string, data: Uint8Array): Promise<void> {
    const tempPath = path.join(path.dirname(filePath), path.basename(filePath) + TEMP_MARKER + crypto.randomUUID());

    try {
        const file = await Deno.open(tempPath, { write: true, createNew: true });
        try {
            let written = 0;
            while (written < data.length) {
                written += await file.write(data.subarray(written));
            }
            await file.sync();
        } finally {
            file.close();
        }
        await renameWithRetry(tempPath, filePath);
    } catch (e) {
        await Deno.remove(tempPath).catch(() => {});
        throw e;
    }
}

export async function writeTextFileAtomic(filePath: string, text: string): Promise<void> {
    await writeFileAtomic(filePath, new TextEncoder().encode(text));
}

/** Remove what interrupted writes left behind. Only call it when nothing is writing to the folder. */
export async function removePartialWrites(dirPath: string): Promise<void> {
    for await (const entry of Deno.readDir(dirPath)) {
        if (entry.isFile && entry.name.includes(TEMP_MARKER)) {
            await Deno.remove(path.join(dirPath, entry.name)).catch(() => {});
        }
    }
}
