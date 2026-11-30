// Register transparent PNG overlays stored under public/frames/custom/.
// Each entry uses: { id, name, pngPath, category, thumbnailPath?, slots? }.
// slots: optional array of { x, y, width, height } in canvas coordinates (620x1762 for vertical)
// defining where each photo should be drawn. If omitted, standard layout slots are used.
export const customFrameRegistry = Object.freeze([
  {
    id: "1",
    name: "Jeans Frame",
    pngPath: "/frames/custom/1.png",
    category: "My Frames",
    // Slot coordinates for 620x1762 vertical photostrip canvas.
    // Derived from PNG (408x612) white openings mapped via cover-scale (2.879x) to canvas.
    slots: [
      { x: 5, y: 26, width: 610, height: 81 },
      { x: 8, y: 484, width: 608, height: 66 },
      { x: 8, y: 936, width: 608, height: 60 },
      { x: 8, y: 1345, width: 608, height: 366 },
    ],
  },
]);
