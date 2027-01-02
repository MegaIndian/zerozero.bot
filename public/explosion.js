// A single transient layer. Bake turbulent edges once, then draw moving sprites.
const stageExplosion = (() => {
  const random = Math.random;
  const clamp = n => Math.max(0, Math.min(1, n));
  let canvas, frame, textures, audio, boom;

  function billow() {
    const size = 128;
    const noise = new Float32Array(size * size);
    for (let step = 32; step >= 2; step /= 2) {
      const stride = size / step + 1;
      const grid = Float32Array.from({ length: stride ** 2 }, () => random() - .5);
      for (let i = 0; i < noise.length; i++) {
        const x = i % size / step, y = Math.floor(i / size) / step;
        const k = Math.floor(x) + Math.floor(y) * stride;
        const u = x % 1, v = y % 1;
        noise[i] += Math.sqrt(step / 32) * (
          (1-v) * ((1-u)*grid[k] + u*grid[k+1]) +
          v * ((1-u)*grid[k+stride] + u*grid[k+stride+1]));
      }
    }
    function sprite(hot) {
      const tile = document.createElement('canvas');
      tile.width = tile.height = size;
      const ctx = tile.getContext('2d');
      const image = ctx.createImageData(size, size);
      const pixels = image.data;
      for (let i = 0; i < noise.length; i++) {
        const x = (i % size - 64) / 64, y = (Math.floor(i / size) - 64) / 64;
        const d = Math.hypot(x, y);
        const density = .72 - d + noise[i] * .44;
        const light = density + noise[i] * .32 - y * .18;
        const gray = 39 + 96 * light;
        pixels[i*4] = hot ? 180 + 300 * light : gray;
        pixels[i*4+1] = hot ? 24 + 300 * light : gray * .94;
        pixels[i*4+2] = hot ? 420 * (light - .46) : gray * .91;
        pixels[i*4+3] = 255 * clamp(density * 3) * clamp((1-d)*6);
      }
      ctx.putImageData(image, 0, 0);
      return tile;
    }
    return { fire: sprite(true), smoke: sprite(false) };
  }

  function sound(volume) {
    audio ??= new AudioContext();
    if (audio.state === 'suspended') audio.resume().catch(() => {});
    // Don't queue a delayed boom behind an autoplay block.
    if (audio.state !== 'running') return;
    const buffer = audio.createBuffer(1, audio.sampleRate, audio.sampleRate);
    const data = buffer.getChannelData(0);
    let rumble = 0;
    for (let i = 0; i < data.length; i++) {
      const t = i / audio.sampleRate;
      const n = random() * 2 - 1;
      rumble += .035 * (n - rumble);
      data[i] = (n * Math.exp(-32*t) + 4 * rumble * Math.exp(-5*t)) * volume * .45;
    }
    boom = audio.createBufferSource();
    boom.buffer = buffer;
    boom.connect(audio.destination);
    boom.start();
  }

  function stop() {
    cancelAnimationFrame(frame);
    canvas?.remove();
    boom?.stop();
    boom = null;
  }

  function play(volume) {
    stop();
    canvas ??= document.createElement('canvas');
    canvas.style.cssText = 'position:fixed;inset:0;width:100%;height:100%;pointer-events:none';
    const scale = Math.min(1, 1920 / innerWidth, 1080 / innerHeight);
    canvas.width = innerWidth * scale;
    canvas.height = innerHeight * scale;
    const ctx = canvas.getContext('2d');
    const unit = Math.min(canvas.width, canvas.height);
    ctx.setTransform(unit, 0, 0, unit, canvas.width / 2, canvas.height * .54);
    document.body.append(canvas);
    textures ??= Array.from({ length: 5 }, billow);
    const clouds = Array.from({ length: 36 }, (_, i) => {
      const angle = i * 2.4, r = .32 * Math.sqrt(1 - i/36);
      return { x: Math.cos(angle)*r*1.22, y: Math.sin(angle)*r,
        size: .15 + random()*.15, rise: .08 + random()*.14,
        heat: .48 + random()*.37 - r, tile: textures[i % textures.length] };
    });
    const sparks = Array.from({ length: 185 }, () => {
      const angle = random()*Math.PI*2, speed = .4 + random()*.76;
      return { x: Math.cos(angle)*speed, y: Math.sin(angle)*speed-.09,
        life: .4 + random()*1.1, width: .001 + random()*.003 };
    });
    const start = performance.now();
    function draw() {
      const t = (performance.now() - start)/1000;
      if (t >= 2.2) return stop();
      ctx.clearRect(-canvas.width/unit, -canvas.height/unit, 2*canvas.width/unit, 2*canvas.height/unit);
      const spread = 1 - Math.exp(-8*t);
      ctx.globalCompositeOperation = 'source-over';
      for (const p of clouds) {
        const x = p.x*(spread + .12*t), y = p.y*spread - t*p.rise;
        const r = p.size*(.22 + .78*spread + .26*t);
        ctx.globalAlpha = .66 * clamp((2.2-t)*.7) ** 2;
        ctx.drawImage(p.tile.smoke, x-r, y-r, r*2, r*2);
        if (t < p.heat) {
          ctx.globalAlpha = clamp((p.heat-t)*4);
          ctx.drawImage(p.tile.fire, x-r, y-r, r*2, r*2);
        }
      }
      ctx.globalCompositeOperation = 'lighter';
      if (t < .52) {
        const radius = .28 + .39*spread;
        const glow = ctx.createRadialGradient(0,0,0,0,0,radius);
        glow.addColorStop(0, '#fffde3');
        glow.addColorStop(.38, '#ffac36bb');
        glow.addColorStop(1, '#ff520000');
        ctx.globalAlpha = (1-t/.52)**2;
        ctx.fillStyle = glow;
        ctx.fillRect(-radius,-radius,2*radius,2*radius);
      }
      for (const p of sparks) {
        if (t >= p.life) continue;
        const tail = Math.max(0, t-.022);
        ctx.globalAlpha = clamp((p.life-t)*3);
        ctx.strokeStyle = t < p.life*.45 ? '#ffdc82' : '#ff6922';
        ctx.lineWidth = p.width;
        ctx.beginPath();
        for (const time of [tail,t]) {
          const distance = 1-Math.exp(-3*time);
          ctx.lineTo(p.x*distance, p.y*distance + .42*time*time);
        }
        ctx.stroke();
      }
      frame = requestAnimationFrame(draw);
    }
    draw();
    if (volume > 0) {
      try { sound(clamp(volume/100)); } catch { /* Silent sources still animate. */ }
    }
  }
  return { play, stop };
})();
