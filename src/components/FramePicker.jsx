import { useState } from "react";

function FrameOption({ frame, selected, onSelect }) {
  return (
    <button
      type="button"
      aria-pressed={selected}
      onClick={() => onSelect(frame)}
      className={"frame-option " + (selected ? "selected" : "")}
      style={{ "--swatch": frame.bg, "--ink": frame.ink }}
    >
      {frame.isCustom ? (
        <span className="frame-custom-thumbnail" aria-hidden="true">
          <img src={frame.thumbnailPath} alt="" />
        </span>
      ) : (
        <span className="swatch" aria-hidden="true" />
      )}
      <span>{frame.name}</span>
      {selected && (
        <span className="frame-selected-mark" aria-hidden="true">
          ✓
        </span>
      )}
    </button>
  );
}

export default function FramePicker({ frames, selectedFrame, onChange, label }) {
  const [category, setCategory] = useState("classic");
  const classicFrames = frames.filter((frame) => !frame.isCustom);
  const customFrames = frames.filter((frame) => frame.isCustom);

  return (
    <div className="frame-picker">
      <div className="frame-picker-categories" role="group" aria-label="Frame categories">
        <button
          type="button"
          className={category === "classic" ? "selected" : ""}
          aria-pressed={category === "classic"}
          onClick={() => setCategory("classic")}
        >
          CLASSIC FRAMES
        </button>
        <button
          type="button"
          className={category === "custom" ? "selected" : ""}
          aria-pressed={category === "custom"}
          onClick={() => setCategory("custom")}
        >
          MY FRAMES
        </button>
      </div>

      {category === "classic" ? (
        <div className="frame-options" role="group" aria-label={label || "Photo strip frame"}>
          {classicFrames.map((frame) => (
            <FrameOption
              key={frame.id}
              frame={frame}
              selected={selectedFrame.id === frame.id}
              onSelect={onChange}
            />
          ))}
        </div>
      ) : customFrames.length ? (
        <div className="frame-options" role="group" aria-label="My Frames">
          {customFrames.map((frame) => (
            <FrameOption
              key={frame.id}
              frame={frame}
              selected={selectedFrame.id === frame.id}
              onSelect={onChange}
            />
          ))}
        </div>
      ) : (
        <div className="my-frames-empty-state">
          <div className="my-frames-placeholder" aria-hidden="true">
            <span className="my-frames-placeholder-label">THE PHOTO&apos;S</span>
            <span className="my-frames-placeholder-window" />
            <span className="my-frames-placeholder-caption" />
          </div>
          <p>Your frames are coming soon!</p>
          <small>Custom frames made by ThePhoto&apos;s.</small>
        </div>
      )}
    </div>
  );
}
