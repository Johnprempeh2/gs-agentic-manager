import { beforeEach, describe, expect, it, vi } from "vitest";

const sharpCalls = vi.hoisted(() => ({ count: 0 }));

vi.mock("sharp", async (importOriginal) => {
  const actual = await importOriginal<typeof import("sharp")>();
  const wrapped = ((...args: Parameters<typeof actual.default>) => {
    sharpCalls.count += 1;
    return actual.default(...args);
  }) as typeof actual.default;
  return { default: wrapped };
});

const { default: sharp } = await import("sharp");
const { detectPhotonRasterFormat, photonAttachmentContentType, validatePhotonAudio, validatePhotonImage } = await import(
  "../../services/photon/media.js"
);

const svg = Buffer.from(
  '<svg xmlns="http://www.w3.org/2000/svg" width="2" height="2"><rect width="2" height="2"/></svg>',
);

async function raster(format: "png" | "jpeg" | "webp" | "gif") {
  const image = await sharp({
    create: { width: 2, height: 2, channels: 3, background: "white" },
  })
    .toFormat(format)
    .toBuffer();
  sharpCalls.count = 0;
  return image;
}

describe("Photon image input validation", () => {
  beforeEach(() => {
    sharpCalls.count = 0;
  });

  it("identifies each allowed raster format from its file signature", async () => {
    for (const format of ["png", "jpeg", "webp", "gif"] as const) {
      expect(detectPhotonRasterFormat(await raster(format))).toBe(format);
    }
    expect(detectPhotonRasterFormat(svg)).toBeNull();
    // Signatures compare raw bytes: setting the high bit of each byte must not
    // read as the ASCII signature.
    const highBit = (text: string, tail: Buffer = Buffer.alloc(8)) =>
      Buffer.concat([Buffer.from([...Buffer.from(text, "latin1")].map(byte => byte | 0x80)), tail]);
    expect(detectPhotonRasterFormat(highBit("GIF89a"))).toBeNull();
    expect(detectPhotonRasterFormat(highBit("GIF87a"))).toBeNull();
    expect(detectPhotonRasterFormat(Buffer.concat([highBit("RIFF", Buffer.alloc(4)), highBit("WEBP")]))).toBeNull();
    expect(detectPhotonRasterFormat(Buffer.alloc(0))).toBeNull();
  });

  it("refuses SVG bytes declared as a raster type before decoding", async () => {
    await expect(validatePhotonImage(svg, "image/png")).rejects.toThrow(
      "declared",
    );
    expect(sharpCalls.count).toBe(0);
  });

  it("refuses image types outside the raster allowlist before decoding", async () => {
    await expect(validatePhotonImage(svg, "image/svg+xml")).rejects.toThrow(
      "allowed raster format",
    );
    expect(sharpCalls.count).toBe(0);
    const png = await raster("png");
    await expect(validatePhotonImage(png, "image/bmp")).rejects.toThrow(
      "allowed raster format",
    );
    expect(sharpCalls.count).toBe(0);
  });

  it("refuses high-bit look-alike signatures before decoding", async () => {
    const lookAlike = Buffer.concat([Buffer.from([0xc7, 0xc9, 0xc6, 0xb8, 0xb9, 0xe1]), svg]);
    await expect(validatePhotonImage(lookAlike, "image/gif")).rejects.toThrow(
      "declared",
    );
    expect(sharpCalls.count).toBe(0);
  });

  it("refuses a raster whose signature does not match the declared type", async () => {
    const png = await raster("png");
    await expect(validatePhotonImage(png, "image/gif")).rejects.toThrow(
      "declared",
    );
    expect(sharpCalls.count).toBe(0);
  });

  it("decodes allowed raster images that match the declared type", async () => {
    const png = await raster("png");
    const jpeg = await raster("jpeg");
    await validatePhotonImage(png, "image/png");
    await validatePhotonImage(jpeg, "image/jpg");
    expect(sharpCalls.count).toBe(2);
  });
});

describe("Photon voice notes (GRE-8691)", () => {
  it("reads the audio type of a voice note Photon declares as octet-stream", () => {
    const note = { fileName: "Audio Message.caf", mimeType: "application/octet-stream", uti: "com.apple.coreaudio-format" };
    expect(photonAttachmentContentType(note)).toBe("audio/x-caf");
    expect(photonAttachmentContentType({ ...note, uti: "" })).toBe("audio/x-caf");
    expect(photonAttachmentContentType({ fileName: "Audio Message.amr", mimeType: "", uti: "org.3gpp.adaptive-multi-rate-audio" })).toBe("audio/amr");
    expect(photonAttachmentContentType({ fileName: "Memo.m4a", mimeType: "application/octet-stream", uti: "" })).toBe("audio/mp4");
    expect(photonAttachmentContentType({ fileName: "photo.jpg", mimeType: "image/jpeg", uti: "public.jpeg" })).toBe("image/jpeg");
    expect(photonAttachmentContentType({ fileName: "data.bin", mimeType: "application/octet-stream", uti: "public.data" })).toBe("application/octet-stream");
  });

  it("accepts real audio signatures and refuses bytes that only claim to be audio", () => {
    expect(() => validatePhotonAudio(Buffer.from("caff\u0000\u0001\u0000\u0000", "latin1"), "audio/x-caf")).not.toThrow();
    expect(() => validatePhotonAudio(Buffer.from("#!AMR\n\u0000", "latin1"), "audio/amr")).not.toThrow();
    expect(() => validatePhotonAudio(Buffer.from("\u0000\u0000\u0000\u0018ftypM4A ", "latin1"), "audio/mp4")).not.toThrow();
    expect(() => validatePhotonAudio(Buffer.from("<html></html>"), "audio/x-caf")).toThrow();
    expect(() => validatePhotonAudio(Buffer.from("<html></html>"), "audio/amr")).toThrow();
    expect(() => validatePhotonAudio(Buffer.from("<html></html>"), "audio/mp4")).toThrow();
    expect(() => validatePhotonAudio(Buffer.from("<html></html>"), "text/plain")).not.toThrow();
  });
});
