import { createElement } from 'react';
import { Capacitor } from '@capacitor/core';
import { AvatarSvg } from '../components/PlayerAvatar';
import { BADGE, LeagueBadge } from '../components/Ranked';
import type { Avatar } from '../game/profile';

/*
 * Immagine del profilo da condividere (storie e post di Instagram, WhatsApp…): 1080×1920 con avatar,
 * nickname, campionato, coppe, targhetta dorata "#posizione" per la top 100 e il link per scaricare il gioco.
 */
export const PLAY_URL = 'https://play.google.com/store/apps/details?id=com.driverclash.app';

export interface CardInfo {
  nickname: string;
  username: string | null;
  avatar: Avatar;
  league: number;
  leagueName: string;
  points: number;
  rank: number | null;
  texts: { top100: string; cups: string; challenge: string; free: string };
}

const W = 1080;
const H = 1920;
const FONT = "'Titillium Web', system-ui, sans-serif";

async function svgImage(el: ReturnType<typeof createElement>): Promise<HTMLImageElement> {
  const { renderToStaticMarkup } = await import('react-dom/server');
  const html = renderToStaticMarkup(el);
  let svg = (html.match(/<svg[\s\S]*<\/svg>/)?.[0] ?? '').replace('<svg', '<svg xmlns="http://www.w3.org/2000/svg"');
  if (!/^<svg[^>]*\swidth=/.test(svg)) svg = svg.replace('<svg', '<svg width="600" height="600"');
  return loadImage(`data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`);
}

function loadImage(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = reject;
    img.src = src;
  });
}

function roundRect(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}

// testo centrato che si rimpicciolisce se non sta nella larghezza
function centerText(ctx: CanvasRenderingContext2D, text: string, y: number, size: number, weight: number, color: string, maxW = W - 160) {
  let s = size;
  do {
    ctx.font = `${weight} ${s}px ${FONT}`;
    s -= 4;
  } while (ctx.measureText(text).width > maxW && s > 20);
  ctx.fillStyle = color;
  ctx.textAlign = 'center';
  ctx.fillText(text, W / 2, y);
}

export async function profileCard(info: CardInfo): Promise<Blob> {
  try {
    await Promise.all([900, 700, 600].map((w) => document.fonts?.load(`${w} 64px 'Titillium Web'`)));
  } catch {
    /* si usa il font di sistema */
  }
  const canvas = document.createElement('canvas');
  canvas.width = W;
  canvas.height = H;
  const ctx = canvas.getContext('2d')!;
  const lg = BADGE[info.league];

  // sfondo: rosso Driver Clash che sfuma nel colore del campionato
  const bg = ctx.createLinearGradient(0, 0, W, H);
  bg.addColorStop(0, '#d7102f');
  bg.addColorStop(0.55, '#5a0716');
  bg.addColorStop(1, '#0e0f13');
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, W, H);
  const glow = ctx.createRadialGradient(W / 2, 760, 50, W / 2, 760, 700);
  glow.addColorStop(0, `${lg.c1}88`);
  glow.addColorStop(1, `${lg.c1}00`);
  ctx.fillStyle = glow;
  ctx.fillRect(0, 0, W, H);
  // righe da pista sullo sfondo
  ctx.save();
  ctx.globalAlpha = 0.07;
  ctx.strokeStyle = '#fff';
  ctx.lineWidth = 26;
  for (let i = -H; i < W + H; i += 120) {
    ctx.beginPath();
    ctx.moveTo(i, 0);
    ctx.lineTo(i + H * 0.6, H);
    ctx.stroke();
  }
  ctx.restore();

  // logo
  try {
    const logo = await loadImage('./logo-card.png'); // logo trasparente (la carta Driver Clash)
    const lw = 190;
    ctx.drawImage(logo, W / 2 - lw / 2, 70, lw, lw * (logo.height / logo.width));
  } catch {
    centerText(ctx, 'DRIVER CLASH', 200, 90, 900, '#fff');
  }

  // avatar in un cerchio con il bordo del campionato
  const ay = 400;
  const ar = 190;
  ctx.save();
  ctx.beginPath();
  ctx.arc(W / 2, ay + ar, ar + 16, 0, Math.PI * 2);
  ctx.fillStyle = lg.trim;
  ctx.fill();
  ctx.beginPath();
  ctx.arc(W / 2, ay + ar, ar, 0, Math.PI * 2);
  ctx.fillStyle = '#1b1d24';
  ctx.fill();
  ctx.clip();
  const avatar = await svgImage(createElement(AvatarSvg, { avatar: info.avatar }));
  ctx.drawImage(avatar, W / 2 - ar, ay, ar * 2, ar * 2);
  ctx.restore();

  // stemma del campionato sul bordo dell'avatar
  const badge = await svgImage(createElement(LeagueBadge, { league: info.league, size: 200 }));
  ctx.drawImage(badge, W / 2 + ar - 130, ay + ar * 2 - 150, 200, 200);

  let y = ay + ar * 2 + 140;
  centerText(ctx, info.nickname, y, 110, 900, '#fff');
  if (info.username) centerText(ctx, `@${info.username}`, (y += 70), 50, 600, 'rgba(255,255,255,.7)');

  // targhetta dorata della top 100
  if (info.rank) {
    y += 70;
    const pw = 620;
    const ph = 230;
    const px = W / 2 - pw / 2;
    ctx.save();
    ctx.shadowColor = 'rgba(0,0,0,.45)';
    ctx.shadowBlur = 40;
    ctx.shadowOffsetY = 14;
    const gold = ctx.createLinearGradient(px, y, px + pw, y + ph);
    gold.addColorStop(0, '#fff3b0');
    gold.addColorStop(0.35, '#e8b931');
    gold.addColorStop(0.65, '#b7841a');
    gold.addColorStop(1, '#ffe27a');
    roundRect(ctx, px, y, pw, ph, 36);
    ctx.fillStyle = gold;
    ctx.fill();
    ctx.restore();
    roundRect(ctx, px + 14, y + 14, pw - 28, ph - 28, 26);
    ctx.strokeStyle = 'rgba(90,55,0,.45)';
    ctx.lineWidth = 5;
    ctx.stroke();
    centerText(ctx, info.texts.top100.toUpperCase(), y + 70, 40, 900, '#5a3700', pw - 80);
    centerText(ctx, `#${info.rank}`, y + 192, 140, 900, '#3a2400', pw - 80);
    y += ph;
  }

  y += info.rank ? 100 : 180; // senza targhetta: campionato più in basso, al centro
  centerText(ctx, info.leagueName, y, info.rank ? 70 : 84, 900, lg.trim);
  centerText(ctx, `🏆 ${info.texts.cups}`, (y += 80), 58, 700, '#fff');

  // invito a scaricare il gioco
  roundRect(ctx, 90, H - 330, W - 180, 230, 40);
  ctx.fillStyle = 'rgba(0,0,0,.4)';
  ctx.fill();
  centerText(ctx, info.texts.challenge, H - 235, 66, 900, '#fff', W - 260);
  centerText(ctx, info.texts.free, H - 160, 46, 600, '#ffd54a', W - 260);

  return new Promise((resolve, reject) => canvas.toBlob((b) => (b ? resolve(b) : reject(new Error('canvas'))), 'image/png'));
}

const toBase64 = (blob: Blob) =>
  new Promise<string>((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve(String(r.result).split(',')[1] ?? '');
    r.onerror = reject;
    r.readAsDataURL(blob);
  });

// Condivide l'immagine con il menu del telefono (Instagram, WhatsApp…); nel browser senza condivisione la scarica.
export async function shareImage(blob: Blob, text: string): Promise<'shared' | 'saved' | 'none'> {
  const name = `driver-clash-${Date.now()}.png`;
  try {
    if (Capacitor.isNativePlatform()) {
      const { Filesystem, Directory } = await import('@capacitor/filesystem');
      const { Share } = await import('@capacitor/share');
      const file = await Filesystem.writeFile({ path: name, data: await toBase64(blob), directory: Directory.Cache });
      await Share.share({ title: 'Driver Clash', text: `${text}\n${PLAY_URL}`, files: [file.uri] });
      return 'shared';
    }
    const file = new File([blob], name, { type: 'image/png' });
    if (navigator.canShare?.({ files: [file] })) {
      await navigator.share({ files: [file], text: `${text}\n${PLAY_URL}` });
      return 'shared';
    }
  } catch {
    return 'none'; // condivisione annullata
  }
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 5000);
  return 'saved';
}
