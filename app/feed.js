// The picture source: the visitor's camera, or a drawn stand-in when there is
// no camera or it was not allowed. Everything downstream only calls draw().

export class Feed {
  constructor() {
    this.kind = 'none'; // 'none' | 'camera' | 'standin'
    this.video = null;
    this.stream = null;
  }

  get ready() {
    return this.kind !== 'none';
  }

  /** forceStandIn skips the camera request (add ?camera=demo to the address). */
  async start(forceStandIn = false) {
    if (this.kind === 'camera') return this.kind;
    if (!forceStandIn && navigator.mediaDevices?.getUserMedia) {
      try {
        this.stream = await navigator.mediaDevices.getUserMedia({
          video: { facingMode: 'user', width: { ideal: 1280 }, height: { ideal: 720 } },
          audio: false,
        });
        this.video = document.createElement('video');
        this.video.playsInline = true;
        this.video.muted = true;
        this.video.srcObject = this.stream;
        await this.video.play();
        this.kind = 'camera';
        return this.kind;
      } catch (err) {
        console.warn('Camera not available, using the stand-in picture.', err);
      }
    }
    this.kind = 'standin';
    return this.kind;
  }

  /** Turns the camera off. The light on the visitor's device goes out. */
  stop() {
    this.stream?.getTracks().forEach((t) => t.stop());
    this.stream = null;
    this.video = null;
    this.kind = 'none';
  }

  /** Fills a w x h area with the current picture, cropped to fit, mirrored like a mirror. */
  draw(ctx, w, h) {
    if (this.kind === 'camera' && this.video.videoWidth) {
      const vw = this.video.videoWidth;
      const vh = this.video.videoHeight;
      const scale = Math.max(w / vw, h / vh);
      const sw = w / scale;
      const sh = h / scale;
      ctx.save();
      ctx.translate(w, 0);
      ctx.scale(-1, 1);
      ctx.drawImage(this.video, (vw - sw) / 2, (vh - sh) / 2, sw, sh, 0, 0, w, h);
      ctx.restore();
    } else {
      drawStandIn(ctx, w, h, performance.now() / 1000);
    }
  }
}

// A simple figure that shifts between a few poses, so every screen of the booth
// still has something to photograph without a camera.
function drawStandIn(ctx, w, h, t) {
  const bg = ctx.createLinearGradient(0, 0, 0, h);
  bg.addColorStop(0, '#cfd6da');
  bg.addColorStop(1, '#8e999f');
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, w, h);

  const u = Math.min(w, h);
  const pose = Math.floor(t / 2.2) % 4;
  const sway = Math.sin(t * 1.3) * 0.02;
  const lean = [0, 0.1, -0.1, 0.04][pose] + sway;
  const cx = w * (0.5 + lean);
  const cy = h * 0.46 + Math.sin(t * 2) * u * 0.008;

  // shoulders
  ctx.fillStyle = '#3d4a57';
  ctx.beginPath();
  ctx.ellipse(cx - lean * w * 0.3, h * 1.02, u * 0.5, u * 0.34, 0, Math.PI, 0);
  ctx.fill();
  // neck
  ctx.fillStyle = '#d9a98a';
  ctx.fillRect(cx - u * 0.07, cy + u * 0.14, u * 0.14, u * 0.16);
  // hair behind
  ctx.fillStyle = '#2a2320';
  ctx.beginPath();
  ctx.ellipse(cx, cy - u * 0.02, u * 0.215, u * 0.25, lean, 0, Math.PI * 2);
  ctx.fill();
  // face
  ctx.fillStyle = '#e8bd9e';
  ctx.beginPath();
  ctx.ellipse(cx, cy + u * 0.02, u * 0.17, u * 0.205, lean, 0, Math.PI * 2);
  ctx.fill();
  // fringe
  ctx.fillStyle = '#2a2320';
  ctx.beginPath();
  ctx.ellipse(cx, cy - u * 0.12, u * 0.18, u * 0.1, lean, Math.PI, 0);
  ctx.fill();
  // eyes
  const wink = pose === 1;
  ctx.fillStyle = '#1b1b1b';
  ctx.lineWidth = u * 0.012;
  ctx.strokeStyle = '#1b1b1b';
  for (const side of [-1, 1]) {
    const ex = cx + side * u * 0.065;
    const ey = cy + u * 0.005;
    if (wink && side === 1) {
      ctx.beginPath();
      ctx.moveTo(ex - u * 0.022, ey);
      ctx.lineTo(ex + u * 0.022, ey);
      ctx.stroke();
    } else {
      ctx.beginPath();
      ctx.arc(ex, ey, u * 0.017, 0, Math.PI * 2);
      ctx.fill();
    }
  }
  // mouth
  ctx.beginPath();
  if (pose === 3) {
    ctx.arc(cx, cy + u * 0.095, u * 0.024, 0, Math.PI * 2); // kiss
    ctx.fillStyle = '#a8483f';
    ctx.fill();
  } else {
    const smile = [0.6, 0.95, 0.3, 0][pose];
    ctx.arc(cx, cy + u * 0.06, u * 0.06, Math.PI * (0.5 - smile * 0.3), Math.PI * (0.5 + smile * 0.3));
    ctx.stroke();
  }
  // a raised hand on two of the poses
  if (pose === 1 || pose === 2) {
    const hx = cx + (pose === 1 ? 1 : -1) * u * 0.27;
    ctx.fillStyle = '#e8bd9e';
    ctx.beginPath();
    ctx.ellipse(hx, cy + u * 0.16, u * 0.05, u * 0.065, 0, 0, Math.PI * 2);
    ctx.fill();
  }

  ctx.fillStyle = 'rgba(255,255,255,0.75)';
  ctx.font = `600 ${Math.max(9, u * 0.045)}px system-ui, sans-serif`;
  ctx.textAlign = 'center';
  ctx.fillText('NO CAMERA · STAND-IN', w / 2, h - u * 0.045);
}
