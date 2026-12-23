// Keep the original image cleanup, but save new media only in this browser.
import { addMedia } from "/v2/local.js";
const MAX_MB = 50, MAX_SEC = 30, SIDE = 2000;

// Redrawing the photo makes it smaller and drops its hidden data, GPS position included
async function clean(file) {
  const img = await createImageBitmap(file).catch(() => { throw new Error(`Couldn’t read "${file.name}". Try a JPG or a screenshot of it.`); });
  const k = Math.min(1, SIDE / Math.max(img.width, img.height)), c = document.createElement("canvas");
  c.width = Math.round(img.width * k); c.height = Math.round(img.height * k);
  c.getContext("2d").drawImage(img, 0, 0, c.width, c.height);
  return new Promise((ok, no) => c.toBlob((b) => (b ? ok(b) : no(new Error("Couldn’t read the photo."))), "image/jpeg", 0.85));
}
const seconds = (file) => new Promise((ok, no) => {
  const v = document.createElement("video"), done = (f, x) => { URL.revokeObjectURL(v.src); f(x); };
  v.preload = "metadata";
  v.onloadedmetadata = () => done(ok, v.duration);
  v.onerror = () => done(no, new Error(`Couldn’t read the video "${file.name}".`));
  v.src = URL.createObjectURL(file);
});
// All files are checked before the first one leaves
export async function check(files) {
  for (const f of files) {
    if (f.type.startsWith("video/")) {
      if (f.size > MAX_MB * 1024 * 1024) throw new Error(`"${f.name}" is larger than ${MAX_MB} MB.`);
      if ((await seconds(f)) > MAX_SEC + 0.5) throw new Error(`"${f.name}" is longer than ${MAX_SEC} seconds.`);
    } else if (!f.type.startsWith("image/")) throw new Error(`"${f.name}" is not a photo or video.`);
  }
}
export async function upload(id, files, { date, place = false, say = () => {} }) {
  for (const [i, f] of files.entries()) {
    say(files.length > 1 ? `Saving ${i + 1} of ${files.length}…` : "Saving…");
    const video = f.type.startsWith("video/");
    const file = video ? f : await clean(f);
    await addMedia(id, file, { date, place, video });
  }
}
