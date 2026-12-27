/** Which full-screen path each device gets (fullscreen.ts). */
import { describe, expect, it } from "vitest";
import { fullscreenMode, isAppleTouch } from "./fullscreen";

const IPHONE_CHROME = "Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) CriOS/131.0 Mobile/15E148 Safari/604.1";
const IPAD_DESKTOP = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Safari/605.1.15";
const ANDROID_CHROME = "Mozilla/5.0 (Linux; Android 14; Pixel 7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Mobile Safari/537.36";

describe("full screen", () => {
  it("Android Chrome and desktops use the Fullscreen API", () => {
    expect(fullscreenMode({ userAgent: ANDROID_CHROME, maxTouchPoints: 5, fullscreenEnabled: true, installed: false })).toBe("api");
  });

  it("an iPhone (any browser) has no API, so it gets the add-to-home-screen steps", () => {
    expect(fullscreenMode({ userAgent: IPHONE_CHROME, maxTouchPoints: 5, fullscreenEnabled: false, installed: false })).toBe("ios");
  });

  it("an iPad that reports a Mac is still Apple touch; with the API it goes full screen", () => {
    expect(isAppleTouch(IPAD_DESKTOP, 5)).toBe(true);
    expect(isAppleTouch(IPAD_DESKTOP, 0)).toBe(false);
    expect(fullscreenMode({ userAgent: IPAD_DESKTOP, maxTouchPoints: 5, fullscreenEnabled: true, installed: false })).toBe("api");
  });

  it("opened from the home screen: no button", () => {
    expect(fullscreenMode({ userAgent: IPHONE_CHROME, maxTouchPoints: 5, fullscreenEnabled: false, installed: true })).toBe("installed");
  });

  it("no API and not Apple touch: no button", () => {
    expect(fullscreenMode({ userAgent: "Mozilla/5.0 (X11; Linux x86_64) Firefox/131.0", maxTouchPoints: 0, fullscreenEnabled: false, installed: false })).toBe("none");
  });
});
