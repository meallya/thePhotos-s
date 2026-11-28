# Adding custom frames

The **My Frames** category is ready for custom frame artwork. It currently has
no registered frames, so it displays an empty state without using a placeholder
image asset.

1. Add your transparent PNG to `public/frames/custom/`.
2. Register it in `src/lib/customFrameRegistry.js`:

```js
export const customFrameRegistry = Object.freeze([
  {
    id: "your-frame-id",
    name: "Your frame name",
    pngPath: "/frames/custom/your-frame.png",
    category: "My Frames",
    // Optional; defaults to pngPath.
    thumbnailPath: "/frames/custom/your-frame.png",
  },
]);
```

Use a unique, URL-safe `id`. The PNG is loaded from its public path and drawn
over every photo slot, preserving its alpha transparency. Its aspect ratio is
preserved and centered within each slot; artwork designed close to the photo
slot ratio (about 1.45:1) will fill the area best. Keep the photo area
transparent so the captured photo remains visible beneath the frame.

Registered frames appear automatically under **My Frames** in both Solo and
Together customization. The same renderer includes the overlay in the strip
preview and final PNG export.
