import { useState } from "react";
import { HeartHandshake, KeyRound, ShieldCheck, Users } from "lucide-react";
import { PHOTO_COUNTS } from "../../lib/photobooth.js";

export default function TogetherLobby({
  busy,
  error,
  onCreateRoom,
  onJoinRoom,
}) {
  const [hostName, setHostName] = useState("");
  const [photoCount, setPhotoCount] = useState(2);
  const [invitationCode, setInvitationCode] = useState("");
  const [guestName, setGuestName] = useState("");

  const submitCreate = (event) => {
    event.preventDefault();
    void onCreateRoom({
      name: hostName || "Partner A",
      photoCount,
    });
  };

  const submitJoin = (event) => {
    event.preventDefault();
    if (!invitationCode.trim()) return;
    void onJoinRoom({ invitationCode: invitationCode.trim(), name: guestName || "Partner B" });
  };

  return (
    <section className="together-lobby" aria-labelledby="together-lobby-title">
      <div className="together-hero-card">
        <div className="section-kicker">LDR PHOTOBOOTH / TOGETHER MODE</div>
        <h1 id="together-lobby-title">
          Two screens.
          <br />
          <em>One little keepsake.</em>
        </h1>
        <p className="together-lead">
          Create a private two-person booth room, share your live camera & optional voice/video call,
          and capture synchronized couple moments together from anywhere.
        </p>
        <div className="together-privacy-pills">
          <span><ShieldCheck size={14} /> Max 2 participants</span>
          <span><Users size={14} /> Auto-expires in 30m</span>
          <span><HeartHandshake size={14} /> Synchronized countdown</span>
        </div>
      </div>

      {error && (
        <p className="error-message together-error" role="alert">
          {error}
        </p>
      )}

      <div className="together-lobby-grid">
        <form className="together-card" onSubmit={submitCreate}>
          <div className="section-kicker">HOST A SESSION</div>
          <h2 className="panel-title">Create a private room</h2>
          <label className="together-field">
            <span>Your display name</span>
            <input
              type="text"
              maxLength={24}
              placeholder="Partner A"
              value={hostName}
              onChange={(e) => setHostName(e.target.value)}
            />
          </label>
          <label className="together-field">
            <span>Moments per couple strip</span>
            <select
              value={photoCount}
              onChange={(e) => setPhotoCount(Number(e.target.value))}
            >
              {PHOTO_COUNTS.map((count) => (
                <option key={count} value={count}>
                  {count} {count === 1 ? "moment" : "moments"} ({count * 2} photos)
                </option>
              ))}
            </select>
            <p className="together-frame-note">Frame dipilih setelah sesi foto.</p>
          </label>
          <button type="submit" className="primary-button" disabled={busy}>
            <HeartHandshake size={16} />
            {busy ? "CREATING ROOM..." : "CREATE PRIVATE ROOM"}
          </button>
        </form>

        <form className="together-card" onSubmit={submitJoin}>
          <div className="section-kicker">JOIN YOUR PARTNER</div>
          <h2 className="panel-title">Enter invitation code</h2>
          <label className="together-field">
            <span>Invitation code</span>
            <input
              type="text"
              required
              maxLength={23}
              autoCapitalize="characters"
              autoComplete="one-time-code"
              spellCheck="false"
              placeholder="XXXX-XXXX-XXXX-XXXX"
              value={invitationCode}
              onChange={(e) => setInvitationCode(e.target.value)}
            />
          </label>
          <label className="together-field">
            <span>Your display name</span>
            <input
              type="text"
              maxLength={24}
              placeholder="Partner B"
              value={guestName}
              onChange={(e) => setGuestName(e.target.value)}
            />
          </label>
          <button
            type="submit"
            className="secondary-button"
            disabled={busy || !invitationCode.trim()}
          >
            <KeyRound size={16} />
            {busy ? "JOINING..." : "JOIN ROOM"}
          </button>
        </form>
      </div>
    </section>
  );
}
