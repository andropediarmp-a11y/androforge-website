import type { CSSProperties } from "react";

export function ReferenceArt({ source, canvas, crop, className = "" }: {
  source: string;
  canvas: [number, number];
  crop: [number, number, number, number];
  className?: string;
}) {
  const [x, y, width, height] = crop;
  const style = {
    aspectRatio: width + " / " + height,
    backgroundImage: "url(/reference/" + source + ".jpg)",
    backgroundSize: (canvas[0] / width * 100) + "% " + (canvas[1] / height * 100) + "%",
    backgroundPosition: (x / (canvas[0] - width) * 100) + "% " + (y / (canvas[1] - height) * 100) + "%",
  } satisfies CSSProperties;
  return <div aria-hidden="true" className={"reference-art " + className} style={style} />;
}
