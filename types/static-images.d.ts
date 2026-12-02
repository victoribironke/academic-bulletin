// Next.js declares imported images in next-env.d.ts, which is generated at build
// time and not committed; CI type-checks before any build, so declare them here.
declare module "*.png" {
  const content: import("next/image").StaticImageData;
  export default content;
}
