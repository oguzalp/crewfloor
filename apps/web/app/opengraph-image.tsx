import { ImageResponse } from 'next/og';

export const alt = 'Crewfloor · Your local agent office';
export const size = { width: 1200, height: 630 };
export const contentType = 'image/png';

// Same mark as app/icon.svg; hex values because the image has no CSS tokens.
const mark = `data:image/svg+xml;utf8,${encodeURIComponent(
  '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 32 32"><rect width="32" height="32" rx="8" fill="#2dd4bf"/><path d="M16 6.5 27 12.6 16 18.7 5 12.6Z" fill="#04201c"/><path d="M5 16.6 16 22.7 27 16.6M5 20.6 16 26.7 27 20.6" fill="none" stroke="#04201c" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" opacity=".55"/><circle cx="11.4" cy="12.6" r="1.9" fill="#2dd4bf"/><circle cx="16" cy="10.1" r="1.9" fill="#2dd4bf"/><circle cx="20.6" cy="12.6" r="1.9" fill="#2dd4bf"/></svg>',
)}`;

export default function OpengraphImage() {
  return new ImageResponse(
    <div
      style={{
        width: '100%',
        height: '100%',
        display: 'flex',
        flexDirection: 'column',
        alignItems: 'center',
        justifyContent: 'center',
        gap: 32,
        background: '#0c0f11',
        color: '#e7eef1',
      }}
    >
      <div style={{ display: 'flex', alignItems: 'center', gap: 36 }}>
        {/* eslint-disable-next-line @next/next/no-img-element -- next/og renders plain img only */}
        <img src={mark} width={160} height={160} alt="" />
        <div style={{ fontSize: 120, fontWeight: 600, letterSpacing: -3 }}>Crewfloor</div>
      </div>
      <div style={{ fontSize: 40, color: '#8d9ba2' }}>Your local agent office</div>
    </div>,
    size,
  );
}
