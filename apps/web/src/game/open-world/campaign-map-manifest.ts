/** The island's baked map: written by scripts/map/bake.mjs. `bounds` is what it covers (m: its north-west corner and its side), north up; `names` go on top as text. */
export const CAMPAIGN_MAP = {
  "chapter": "ch1",
  "version": "campaign-ch1-world-v5",
  "worldHash": "019b306a",
  "bounds": {
    "minX": -512,
    "minZ": -512,
    "size": 1024
  },
  "names": [
    {
      "name": "Thaw Cove",
      "x": 300,
      "z": 330
    },
    {
      "name": "Motor Pool",
      "x": 320,
      "z": 40
    },
    {
      "name": "Container Yard",
      "x": 60,
      "z": 220
    },
    {
      "name": "Crew Quarters",
      "x": 40,
      "z": -20
    },
    {
      "name": "Signal Hill",
      "x": -240,
      "z": -50
    },
    {
      "name": "Pump Station",
      "x": -150,
      "z": -200
    },
    {
      "name": "Launch Plaza",
      "x": 0,
      "z": -338
    },
    {
      "name": "Lighthouse",
      "x": 330,
      "z": -330
    }
  ],
  "files": {
    "1024": "/maps/campaign-ch1-1024-3f853c50f7.webp",
    "2048": "/maps/campaign-ch1-2048-9fd7746029.webp",
    "4096": "/maps/campaign-ch1-4096-e8ad70b81e.webp"
  }
} as const;
