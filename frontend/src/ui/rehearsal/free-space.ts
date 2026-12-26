const MARGIN = 8;

/**
 * Where something this wide fits over the bar: beside the corner with the video or the strumming guide,
 * never over it (N13). Without room beside it, `lift` is what it has to go up.
 */
export function freeSpace(width: number): { min: number; max: number; lift: number } {
    const min = MARGIN;
    const max = document.documentElement.clientWidth - MARGIN;
    const dock = document.querySelector(".corner-dock")?.getBoundingClientRect();
    if (!dock?.width || !dock.height) return { min, max, lift: 0 };
    const isRight = dock.left > max / 2;
    const free = isRight ? dock.left - MARGIN - min : max - dock.right - MARGIN;
    if (free < width) return { min, max, lift: dock.height + MARGIN };
    return isRight ? { min, max: dock.left - MARGIN, lift: 0 } : { min: dock.right + MARGIN, max, lift: 0 };
}
