/**
 * The page is on screen before its code is: this keeps a tap on a [data-early] button for when it
 * can answer. The layout writes it into every page, and /thaw's content policy allows it by its hash.
 */
export const KEEP_EARLY_TAP = `addEventListener("click",function(e){if(e.target.closest&&e.target.closest("[data-early]"))document.documentElement.dataset.early=""},true)`;
