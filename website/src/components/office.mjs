/** Draws the landing page's office floor as an isometric SVG, at build time. */
const U = 46;
const COS = Math.cos(Math.PI / 6);
/** Floor coordinates to the drawing: x runs down-right, y down-left, z up. */
export const iso = (x, y, z = 0) => [(x - y) * U * COS, (x + y) * U * 0.5 - z * U];
const path = (...points) =>
  `M${points.map((p) => p.map((n) => n.toFixed(1)).join(' ')).join('L')}Z`;
const mix = (color, share, base) => `color-mix(in srgb, ${color} ${share}%, ${base})`;
const shape = (d, fill, extra = '') => `<path d="${d}" style="fill:${fill}" ${extra}/>`;

/** A box standing on the floor: top, left and right faces. */
function box([x, y, z], [w, d, h], [top, left, right]) {
  const at = (dx, dy, dz) => iso(x + dx, y + dy, z + dz);
  return (
    shape(path(at(0, d, h), at(w, d, h), at(w, d, 0), at(0, d, 0)), left) +
    shape(path(at(w, 0, h), at(w, d, h), at(w, d, 0), at(w, 0, 0)), right) +
    shape(path(at(0, 0, h), at(w, 0, h), at(w, d, h), at(0, d, h)), top)
  );
}

const SIZE = 4;
const PITCH = 4.7;
export const roomAt = (column, row) => [column * PITCH, row * PITCH];

function room({ column, row, name, color, lit }) {
  const [x, y] = roomAt(column, row);
  const share = lit ? 34 : 15;
  const floor = box(
    [x, y, -0.22],
    [SIZE, SIZE, 0.22],
    [
      mix(color, share, 'var(--floor)'),
      mix(color, share + 16, '#0a1214'),
      mix(color, share + 4, '#070d0f'),
    ],
  );
  const [lx, ly] = iso(x + 1.1, y + SIZE - 0.3);
  const label = name
    ? `<text transform="matrix(${COS} .5 ${-COS} .5 ${lx.toFixed(1)} ${ly.toFixed(1)})" style="fill:${mix(color, 75, '#fff')}">${name}</text>`
    : '';
  return `<g>${floor}${label}</g>`;
}

const WOOD = ['#e9eef0', '#a9b7bd', '#c6d1d5'];
const DARK = ['#1c272c', '#0d1417', '#141d21'];

/** A desk with its agent. The person sits behind the desk and looks towards the reader. */
function desk({ id, at: [x, y], color, skin, hair }) {
  const [px, py] = iso(x + 0.7, y + 0.05, 0.62);
  const screen = path(
    iso(x + 0.45, y + 0.82, 0.78),
    iso(x + 1.05, y + 0.82, 0.78),
    iso(x + 1.05, y + 0.82, 1.2),
    iso(x + 0.45, y + 0.82, 1.2),
  );
  const [cx, cy] = iso(x + 0.75, y + 0.55);
  return `<g class="agent" data-agent="${id}" style="--c:${color}">
    <ellipse class="ring" cx="${cx.toFixed(1)}" cy="${cy.toFixed(1)}" rx="${U * 1.12}" ry="${U * 0.65}"/>
    ${box([x + 0.42, y - 0.2, 0], [0.56, 0.5, 0.42], DARK)}
    <g class="person">
      <rect x="${(px - 13).toFixed(1)}" y="${(py - 18).toFixed(1)}" width="26" height="42" rx="12" style="fill:${color}"/>
      <rect x="${(px + 1).toFixed(1)}" y="${(py - 18).toFixed(1)}" width="12" height="42" rx="11" style="fill:${mix(color, 78, '#000')}"/>
      <circle cx="${px.toFixed(1)}" cy="${(py - 27).toFixed(1)}" r="12" fill="${skin}"/>
      <path d="M${(px - 12.5).toFixed(1)} ${(py - 27).toFixed(1)}a12.5 12.5 0 0 1 25 0q-6-6-12.500-6t-12.500 6Z" fill="${hair}"/>
    </g>
    ${box([x, y + 0.55, 0.56], [1.5, 0.75, 0.1], WOOD)}
    ${box([x + 0.05, y + 1.16, 0], [0.1, 0.1, 0.56], DARK)}
    ${box([x + 1.35, y + 1.16, 0], [0.1, 0.1, 0.56], DARK)}
    ${box([x + 1.35, y + 0.6, 0], [0.1, 0.1, 0.56], DARK)}
    ${box([x + 0.42, y + 0.76, 0.76], [0.66, 0.06, 0.46], DARK)}
    <path class="screen" d="${screen}"/>
  </g>`;
}

function plant([x, y]) {
  const [px, py] = iso(x + 0.25, y + 0.25, 0.4);
  const leaf = (dx, dy, r, c) =>
    `<circle cx="${(px + dx).toFixed(1)}" cy="${(py + dy).toFixed(1)}" r="${r}" fill="${c}"/>`;
  return (
    box([x, y, 0], [0.5, 0.5, 0.4], ['#d9b48f', '#a77b55', '#c0926a']) +
    leaf(-8, -10, 11, '#1d7a52') +
    leaf(9, -12, 11, '#23935f') +
    leaf(0, -24, 12, '#2fb274')
  );
}

export function office({ rooms, desks, plants }) {
  const depth = ([x, y]) => x + y;
  const things = [
    ...desks.map((d) => ({ at: depth(d.at) + 1, svg: desk(d) })),
    ...plants.map((p) => ({ at: depth(p) + 0.5, svg: plant(p) })),
  ].sort((a, b) => a.at - b.at);
  const floors = [...rooms].sort((a, b) => a.column + a.row - b.column - b.row);
  return floors.map(room).join('') + things.map((t) => t.svg).join('');
}
