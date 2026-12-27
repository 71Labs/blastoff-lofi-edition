/** The front page's clips of the game: written by scripts/clips/publish.py. */
export const CLIPS = {
  "battle": {
    "still": "/ui/clips/battle-5540b8e796.webp",
    "webm": "/ui/clips/battle-7c57de977e.webm",
    "mp4": "/ui/clips/battle-34e81bfb94.mp4"
  },
  "boat": {
    "still": "/ui/clips/boat-2b9f493dbf.webp",
    "webm": "/ui/clips/boat-c8dbfea933.webm",
    "mp4": "/ui/clips/boat-13f0e4123c.mp4"
  },
  "bulwark": {
    "still": "/ui/clips/bulwark-aa329f54e7.webp",
    "webm": "/ui/clips/bulwark-35ceabb000.webm",
    "mp4": "/ui/clips/bulwark-bcfa750f2e.mp4"
  },
  "drive": {
    "still": "/ui/clips/drive-e503e7a99c.webp",
    "webm": "/ui/clips/drive-d56484aba4.webm",
    "mp4": "/ui/clips/drive-1c30ab530d.mp4"
  },
  "fight": {
    "still": "/ui/clips/fight-0577244e7f.webp",
    "webm": "/ui/clips/fight-0ee34f29bf.webm",
    "mp4": "/ui/clips/fight-b148fa3921.mp4"
  },
  "frosttusk": {
    "still": "/ui/clips/frosttusk-39d78b6773.webp",
    "webm": "/ui/clips/frosttusk-49da951fe5.webm",
    "mp4": "/ui/clips/frosttusk-eb8cdef928.mp4"
  },
  "frostwarden": {
    "still": "/ui/clips/frostwarden-a3b2a93f12.webp",
    "webm": "/ui/clips/frostwarden-c338c4c5e3.webm",
    "mp4": "/ui/clips/frostwarden-9f234c51a6.mp4"
  },
  "golem": {
    "still": "/ui/clips/golem-bdf5458f17.webp",
    "webm": "/ui/clips/golem-53a1b3c25c.webm",
    "mp4": "/ui/clips/golem-397767e513.mp4"
  },
  "view": {
    "still": "/ui/clips/view-cdc84dd394.webp",
    "webm": "/ui/clips/view-395d9b4161.webm",
    "mp4": "/ui/clips/view-8024977d59.mp4"
  },
  "wisp": {
    "still": "/ui/clips/wisp-cf91d41786.webp",
    "webm": "/ui/clips/wisp-6d386e48c0.webm",
    "mp4": "/ui/clips/wisp-baae2a626a.mp4"
  }
} as const;

export type ClipName = keyof typeof CLIPS;
