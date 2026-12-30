/**
 * Goes up with any change to how a match plays, so a page from before a release isn't checked
 * against the rules after it. __tests__/replay.test.mts fails until it does.
 */
export const RULES_VERSION = 1;
