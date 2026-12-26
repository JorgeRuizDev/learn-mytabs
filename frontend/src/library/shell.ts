/** Keep what the library needs to open again without a connection (N15). The player prepares its own resources. */
export async function keepShell() {
    if (!import.meta.env.PROD || !("serviceWorker" in navigator) || !("caches" in window)) return;
    try {
        await navigator.serviceWorker.register("/sw.js");
        const assets = performance.getEntriesByType("resource").map(({ name }) => name).filter((name) => name.startsWith(location.origin + "/assets/"));
        const cache = await caches.open("mytabs-shell");
        await Promise.all([...new Set(assets)].map(async (url) => {
            if (!await cache.match(url)) await cache.add(new Request(url, { cache: "force-cache" }));
        }));
        // The page goes after its files, and the old files after the page
        await cache.add("/");
        for (const { url } of await cache.keys()) {
            if (url.includes("/assets/") && !assets.includes(url)) await cache.delete(url);
        }
    } catch (error) {
        console.warn("The library will need a connection to open", error);
    }
}
