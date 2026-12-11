// The Lineup's portraits: flat drawings built from a few traits, so every face is ours and costs nothing to ship.
// viewBox is 100 x 110: head centred at (50, 52), shoulders at the bottom edge.
import { memo } from 'react';

export type Hair = 'bald' | 'buzz' | 'short' | 'part' | 'slick' | 'curly' | 'afro' | 'long' | 'bob' | 'bun' | 'pony' | 'mohawk'
  | 'spiky' | 'locs' | 'pixie' | 'receding' | 'wavy' | 'topknot';
export type Look = {
  skin: 1 | 2 | 3 | 4 | 5 | 6;
  hair: Hair; hairColor: string;
  facial?: 'stubble' | 'mustache' | 'beard' | 'goatee' | 'chops';
  glasses?: 'round' | 'square' | 'cateye' | 'shades' | 'half';
  hat?: 'beanie' | 'cap' | 'bucket' | 'fedora' | 'wrap' | 'bandana' | 'visor' | 'cowboy' | 'beret';
  hatColor?: string;
  earrings?: boolean; freckles?: boolean; blush?: boolean; mole?: boolean;
  old?: boolean;
  mouth?: 'smile' | 'grin' | 'flat' | 'smirk' | 'o';
  brows?: 'thin' | 'thick' | 'arched' | 'worried';
  top: 'tee' | 'hoodie' | 'blazer' | 'turtle' | 'overalls' | 'collar' | 'vest' | 'scrubs' | 'flannel';
  topColor: string; bg: string;
};

const SKIN = ['#f6d7c3', '#eec1a0', '#d9a07a', '#b97c54', '#8d5a3b', '#5e3b27'];
const shade = (hex: string, k: number) => {
  const n = parseInt(hex.slice(1), 16);
  const f = (v: number) => Math.max(0, Math.min(255, Math.round(k < 0 ? v * (1 + k) : v + (255 - v) * k)));
  return `#${[(n >> 16) & 255, (n >> 8) & 255, n & 255].map(f).map(v => v.toString(16).padStart(2, '0')).join('')}`;
};

/** Hair drawn behind the head (long styles fall past the ears). */
function BackHair({ s, c }: { s: Hair; c: string }) {
  switch (s) {
    case 'long': return <path d="M26 48C23 24 77 24 74 48L79 96C68 101 32 101 21 96Z" fill={c} />;
    case 'wavy': return <path d="M26 48C23 24 77 24 74 48C78 60 72 68 77 80C70 86 30 86 23 80C28 68 22 60 26 48Z" fill={c} />;
    case 'bob': return <path d="M26 48C24 22 76 22 74 48L76 74C69 79 31 79 24 74Z" fill={c} />;
    case 'afro': return <circle cx="50" cy="42" r="31" fill={c} />;
    case 'locs': return (<g fill={c}>
      <path d="M25 48C22 24 78 24 75 48L80 98H20Z" />
      {[27, 33, 39, 61, 67, 73].map(x => <rect key={x} x={x - 2.2} y="60" width="4.4" height="40" rx="2.2" fill={shade(c, -0.25)} />)}
    </g>);
    case 'pony': return <path d="M66 36C82 38 84 62 78 84C74 88 71 84 72 78C76 62 72 48 64 42Z" fill={c} />;
    default: return null;
  }
}

/** Hair drawn over the top of the head. */
function FrontHair({ s, c }: { s: Hair; c: string }) {
  const cap = 'M28.5 50C26 29 36 21 50 21C64 21 74 29 71.5 50C70 42 67 37 62 35C55 38 44 38 36 35C32 38 30 43 28.5 50Z';
  switch (s) {
    case 'bald': return <ellipse cx="44" cy="33" rx="7" ry="3" fill="#fff" opacity=".18" transform="rotate(-18 44 33)" />;
    case 'buzz': return <path d="M29 47C27 28 37 23 50 23C63 23 73 28 71 47C68 37 60 32 50 32C40 32 32 37 29 47Z" fill={c} opacity=".55" />;
    case 'receding': return (<g fill={c}>
      <path d="M29 52C27 42 29 36 33 33C33 40 32 46 31 52Z" /><path d="M71 52C73 42 71 36 67 33C67 40 68 46 69 52Z" />
      <path d="M38 27C44 24 56 24 62 27C57 26 43 26 38 27Z" opacity=".6" />
    </g>);
    case 'short': return <path d={cap} fill={c} />;
    case 'part': return (<g fill={c}>
      <path d="M28.5 50C26 29 36 21 50 21C64 21 74 29 71.5 50C70 41 66 36 60 34C52 36 44 34 41 31C36 36 31 42 28.5 50Z" />
    </g>);
    case 'slick': return <path d="M29 46C27 26 38 21 50 21C62 21 73 26 71 46C69 36 61 30 50 30C39 30 31 36 29 46Z" fill={c} />;
    case 'spiky': return <path d="M28.5 50C27 36 29 30 31 27L34 19L39 25L43 16L48 23L53 15L57 23L62 17L65 25L70 22L70 31C72 36 72 44 71.5 50C69 42 64 37 58 36C52 38 46 38 40 36C35 38 31 43 28.5 50Z" fill={c} />;
    case 'curly': return (<g fill={c}>
      {[[32, 36], [38, 28], [46, 24], [54, 24], [62, 28], [68, 36], [30, 44], [70, 44], [42, 31], [58, 31], [50, 29]].map(([x, y]) => <circle key={`${x}${y}`} cx={x} cy={y} r="7" />)}
    </g>);
    case 'afro': return <path d="M28 50C26 34 34 30 40 34C44 30 56 30 60 34C66 30 74 34 72 50C70 44 66 40 60 39C54 41 46 41 40 39C34 40 30 44 28 50Z" fill={shade(c, 0.08)} />;
    case 'long': case 'wavy': case 'locs': return <path d="M28 54C26 29 36 21 50 21C64 21 74 29 72 54C70 42 64 34 50 32C40 35 33 42 28 54Z" fill={c} />;
    case 'bob': return <path d="M28 54C26 29 36 21 50 21C64 21 74 29 72 54C70 44 66 38 62 36C54 39 42 39 30 41C29 45 28.5 50 28 54Z" fill={c} />;
    case 'bun': return (<g fill={c}><circle cx="50" cy="18" r="9" /><path d={cap} /></g>);
    case 'topknot': return (<g fill={c}><ellipse cx="50" cy="20" rx="6" ry="5" /><path d="M29 47C27 27 37 22 50 22C63 22 73 27 71 47C68 37 60 31 50 31C40 31 32 37 29 47Z" /></g>);
    case 'pony': return <path d="M29 48C27 27 37 22 50 22C63 22 73 27 71 48C69 37 61 31 50 31C39 31 31 37 29 48Z" fill={c} />;
    case 'mohawk': return (<g fill={c}><path d="M29 47C27 28 37 23 50 23C63 23 73 28 71 47C68 37 60 32 50 32C40 32 32 37 29 47Z" opacity=".35" />
      <path d="M45 34C44 22 46 12 50 9C54 12 56 22 55 34C52 32 48 32 45 34Z" /></g>);
    case 'pixie': return <path d="M28.5 50C26 29 36 21 50 21C64 21 74 29 71.5 48C70 41 68 37 65 35C58 41 46 43 36 40C33 43 30 46 28.5 50Z" fill={c} />;
  }
  return null;
}

function Hat({ h, c }: { h: NonNullable<Look['hat']>; c: string }) {
  const dk = shade(c, -0.25);
  switch (h) {
    case 'beanie': return (<g><path d="M27 42C26 22 38 15 50 15C62 15 74 22 73 42Z" fill={c} /><rect x="25" y="36" width="50" height="9" rx="4" fill={dk} /><circle cx="50" cy="13" r="5" fill={dk} /></g>);
    case 'cap': return (<g><path d="M28 40C27 23 38 17 50 17C62 17 73 23 72 40Z" fill={c} /><path d="M28 40C40 37 52 37 58 39C46 40 36 42 20 45C19 42 23 40 28 40Z" fill={dk} /><circle cx="50" cy="17" r="2" fill={dk} /></g>);
    case 'bucket': return (<g><path d="M31 38C31 22 40 18 50 18C60 18 69 22 69 38Z" fill={c} /><path d="M22 44C26 36 74 36 78 44C70 41 30 41 22 44Z" fill={dk} /><rect x="30" y="34" width="40" height="5" fill={dk} opacity=".5" /></g>);
    case 'fedora': return (<g><path d="M33 36C32 20 40 15 50 18C60 15 68 20 67 36Z" fill={c} /><rect x="32" y="31" width="36" height="5" fill={dk} /><ellipse cx="50" cy="37" rx="28" ry="5" fill={c} /></g>);
    case 'cowboy': return (<g><path d="M34 36C33 20 41 14 50 19C59 14 67 20 66 36Z" fill={c} /><rect x="33" y="31" width="34" height="4" fill={dk} /><path d="M14 34C22 42 78 42 86 34C80 40 72 42 50 42C28 42 20 40 14 34Z" fill={c} stroke={dk} strokeWidth="1" /></g>);
    case 'wrap': return (<g><path d="M26 46C22 20 38 10 50 12C64 10 80 22 74 46C70 36 62 34 50 34C38 34 30 36 26 46Z" fill={c} /><path d="M44 14C48 20 58 20 62 13C56 10 48 10 44 14Z" fill={dk} /><path d="M33 30C42 24 58 24 67 30" stroke={dk} strokeWidth="1.5" fill="none" /></g>);
    case 'bandana': return (<g><path d="M28 40C28 25 38 20 50 20C62 20 72 25 72 40C64 36 36 36 28 40Z" fill={c} /><path d="M71 38L80 44L74 46Z" fill={dk} />
      {[36, 44, 52, 60].map(x => <circle key={x} cx={x} cy="30" r="1.2" fill="#fff" opacity=".7" />)}</g>);
    case 'visor': return (<g><rect x="28" y="33" width="44" height="6" rx="3" fill={c} /><path d="M30 38C40 36 56 36 62 38C52 42 40 44 22 46C22 42 25 39 30 38Z" fill={dk} /></g>);
    case 'beret': return (<g><ellipse cx="46" cy="27" rx="25" ry="10" fill={c} transform="rotate(-8 46 27)" /><circle cx="44" cy="17" r="2" fill={dk} /></g>);
  }
}

function Body({ l, skin }: { l: Look; skin: string }) {
  const c = l.topColor; const dk = shade(c, -0.22);
  const shoulders = 'M10 110C10 90 28 83 50 83C72 83 90 90 90 110Z';
  const neck = <path d="M42 68H58V86C54 90 46 90 42 86Z" fill={shade(skin, -0.12)} />;
  switch (l.top) {
    case 'hoodie': return (<g>{neck}<path d={shoulders} fill={c} /><path d="M30 86C34 78 66 78 70 86C64 94 36 94 30 86Z" fill={dk} /><path d="M38 88C42 92 58 92 62 88" fill="none" stroke={shade(skin, -0.12)} strokeWidth="5" />
      <line x1="45" y1="94" x2="44" y2="104" stroke="#fff" strokeWidth="1.2" opacity=".7" /><line x1="55" y1="94" x2="56" y2="104" stroke="#fff" strokeWidth="1.2" opacity=".7" /></g>);
    case 'blazer': return (<g>{neck}<path d={shoulders} fill={c} /><path d="M42 84L50 100L58 84Z" fill="#f4f1ea" /><path d="M42 84L48 104L38 96L40 86Z" fill={dk} /><path d="M58 84L52 104L62 96L60 86Z" fill={dk} /><path d="M48 88L50 100L52 88L50 86Z" fill={l.hatColor || '#c0392b'} /></g>);
    case 'turtle': return (<g>{neck}<path d={shoulders} fill={c} /><rect x="40" y="76" width="20" height="12" rx="5" fill={dk} /></g>);
    case 'overalls': return (<g>{neck}<path d={shoulders} fill="#f2efe8" /><path d="M32 110V96H68V110Z" fill={c} /><rect x="34" y="84" width="5" height="14" fill={c} /><rect x="61" y="84" width="5" height="14" fill={c} /><circle cx="36.5" cy="96" r="1.6" fill="#ddd" /><circle cx="63.5" cy="96" r="1.6" fill="#ddd" /></g>);
    case 'collar': return (<g>{neck}<path d={shoulders} fill={c} /><path d="M40 82L50 92L44 96Z" fill="#fff" /><path d="M60 82L50 92L56 96Z" fill="#fff" /><line x1="50" y1="92" x2="50" y2="110" stroke={dk} strokeWidth="1" />{[98, 104].map(y => <circle key={y} cx="50" cy={y} r=".9" fill={dk} />)}</g>);
    case 'vest': return (<g>{neck}<path d={shoulders} fill="#f4f1ea" /><path d="M14 110C14 94 24 86 40 84L48 110Z" fill={c} /><path d="M86 110C86 94 76 86 60 84L52 110Z" fill={c} /></g>);
    case 'scrubs': return (<g>{neck}<path d={shoulders} fill={c} /><path d="M41 84L50 96L59 84" fill="none" stroke={dk} strokeWidth="2" /><rect x="60" y="96" width="10" height="7" rx="1" fill={dk} opacity=".6" /></g>);
    case 'flannel': return (<g>{neck}<path d={shoulders} fill={c} />
      {[22, 34, 46, 58, 70].map(x => <rect key={x} x={x} y="86" width="3" height="24" fill={dk} opacity=".55" />)}
      {[94, 102].map(y => <rect key={y} x="12" y={y} width="76" height="2.4" fill={dk} opacity=".45" />)}
      <path d="M40 82L50 92L44 96Z" fill={dk} /><path d="M60 82L50 92L56 96Z" fill={dk} /></g>);
    default: return (<g>{neck}<path d={shoulders} fill={c} /><path d="M40 84C42 90 58 90 60 84" fill={shade(skin, -0.12)} /></g>);
  }
}

function Mouth({ m, lip }: { m: NonNullable<Look['mouth']>; lip: string }) {
  switch (m) {
    case 'grin': return <path d="M42 64C44 71 56 71 58 64Z" fill="#fff" stroke={lip} strokeWidth="1.6" strokeLinejoin="round" />;
    case 'flat': return <path d="M44 66H56" stroke={lip} strokeWidth="2" strokeLinecap="round" />;
    case 'smirk': return <path d="M43 66C48 67 53 66 57 62" stroke={lip} strokeWidth="2" fill="none" strokeLinecap="round" />;
    case 'o': return <ellipse cx="50" cy="66" rx="3" ry="3.6" fill={lip} />;
    default: return <path d="M43 64C46 69 54 69 57 64" stroke={lip} strokeWidth="2" fill="none" strokeLinecap="round" />;
  }
}

function Brows({ b, c }: { b: NonNullable<Look['brows']>; c: string }) {
  const w = b === 'thick' ? 2.8 : b === 'thin' ? 1.2 : 1.8;
  const [l, r] = b === 'arched' ? ['M36 47C39 43 44 43 46 46', 'M54 46C56 43 61 43 64 47']
    : b === 'worried' ? ['M36 45C39 45 43 44 46 42', 'M54 42C57 44 61 45 64 45'] : ['M36 46C39 44 43 44 46 45', 'M54 45C57 44 61 44 64 46'];
  return <g stroke={c} strokeWidth={w} fill="none" strokeLinecap="round"><path d={l} /><path d={r} /></g>;
}

function Glasses({ g }: { g: NonNullable<Look['glasses']> }) {
  const st = { stroke: '#1d1b22', strokeWidth: 1.6, fill: 'none' };
  switch (g) {
    case 'round': return <g {...st}><circle cx="41" cy="53" r="6" /><circle cx="59" cy="53" r="6" /><path d="M47 53H53" /></g>;
    case 'square': return <g {...st}><rect x="34" y="48" width="13" height="10" rx="2" /><rect x="53" y="48" width="13" height="10" rx="2" /><path d="M47 52H53" /></g>;
    case 'cateye': return <g {...st} strokeWidth={2}><path d="M33 49C38 47 44 48 47 50C46 56 42 58 38 57C35 56 34 53 33 49Z" /><path d="M67 49C62 47 56 48 53 50C54 56 58 58 62 57C65 56 66 53 67 49Z" /><path d="M47 51H53" /></g>;
    case 'half': return <g {...st}><path d="M34 54H47C47 58 44 59 40.5 59C37 59 34 58 34 54Z" /><path d="M53 54H66C66 58 63 59 59.5 59C56 59 53 58 53 54Z" /><path d="M47 54H53" /></g>;
    case 'shades': return <g><path d="M33 49H47V55C47 58 44 59 40 59C36 59 33 58 33 55Z" fill="#1d1b22" /><path d="M53 49H67V55C67 58 64 59 60 59C56 59 53 58 53 55Z" fill="#1d1b22" /><path d="M47 51H53" stroke="#1d1b22" strokeWidth="1.6" />
      <path d="M36 51L40 51" stroke="#fff" strokeWidth="1" opacity=".5" /></g>;
  }
}

function Facial({ f, c }: { f: NonNullable<Look['facial']>; c: string }) {
  switch (f) {
    case 'stubble': return <path d="M30 58C31 72 40 78 50 78C60 78 69 72 70 58C66 70 58 72 50 72C42 72 34 70 30 58Z" fill={c} opacity=".28" />;
    case 'mustache': return <path d="M41 62C44 58 48 59 50 61C52 59 56 58 59 62C56 64 52 63 50 62C48 63 44 64 41 62Z" fill={c} />;
    case 'goatee': return (<g fill={c}><path d="M43 61C46 59 54 59 57 61C54 62 46 62 43 61Z" /><path d="M45 70C47 77 53 77 55 70C52 72 48 72 45 70Z" /></g>);
    case 'chops': return (<g fill={c}><path d="M29 50C29 62 33 68 38 70C36 64 35 58 34 50Z" /><path d="M71 50C71 62 67 68 62 70C64 64 65 58 66 50Z" /></g>);
    case 'beard': return <path d="M29 52C29 72 38 82 50 82C62 82 71 72 71 52C68 62 64 66 58 66C55 61 45 61 42 66C36 66 32 62 29 52ZM44 66C46 68 54 68 56 66C54 64 46 64 44 66Z" fill={c} fillRule="evenodd" />;
  }
}

export const Face = memo(function Face({ look, title, className }: { look: Look; title?: string; className?: string }) {
  const skin = SKIN[look.skin - 1];
  const lip = shade(skin, -0.45);
  const browC = look.hair === 'bald' || look.hair === 'buzz' ? shade(skin, -0.5) : shade(look.hairColor, -0.1);
  const hatHidesHair = look.hat && look.hat !== 'bandana' && look.hat !== 'visor';
  return (
    <svg viewBox="0 0 100 110" className={className} role="img" aria-label={title} preserveAspectRatio="xMidYMid slice">
      <rect width="100" height="110" fill={look.bg} />
      <circle cx="82" cy="18" r="26" fill="#fff" opacity=".08" />
      {!(hatHidesHair && (look.hair === 'afro')) && <BackHair s={look.hair} c={look.hairColor} />}
      <Body l={look} skin={skin} />
      <circle cx="29" cy="55" r="5" fill={shade(skin, -0.06)} /><circle cx="71" cy="55" r="5" fill={shade(skin, -0.06)} />
      <ellipse cx="50" cy="52" rx="21.5" ry="25.5" fill={skin} />
      {look.earrings && <g fill="#f2c14e"><circle cx="28.5" cy="62" r="2" /><circle cx="71.5" cy="62" r="2" /></g>}
      {look.old && <g stroke={shade(skin, -0.25)} strokeWidth=".8" fill="none" strokeLinecap="round"><path d="M42 36C46 35 54 35 58 36" /><path d="M43 39C47 38.4 53 38.4 57 39" />
        <path d="M33 54L30 55M33 57L30 59M67 54L70 55M67 57L70 59" /><path d="M39 61C40 64 41 66 42 67M61 61C60 64 59 66 58 67" /></g>}
      {look.blush && <g fill="#ff7a7a" opacity=".28"><ellipse cx="37" cy="61" rx="4.5" ry="2.6" /><ellipse cx="63" cy="61" rx="4.5" ry="2.6" /></g>}
      {look.freckles && <g fill={shade(skin, -0.32)}>{[[36, 58], [39, 60], [42, 58], [58, 58], [61, 60], [64, 58], [38, 62], [62, 62]].map(([x, y]) => <circle key={`${x}${y}`} cx={x} cy={y} r=".75" />)}</g>}
      {look.mole && <circle cx="60" cy="64" r="1" fill={shade(skin, -0.5)} />}
      <g fill="#1d1b22"><ellipse cx="41" cy="53" rx="2.2" ry="2.5" /><ellipse cx="59" cy="53" rx="2.2" ry="2.5" /></g>
      <g fill="#fff"><circle cx="41.8" cy="52.2" r=".7" /><circle cx="59.8" cy="52.2" r=".7" /></g>
      <Brows b={look.brows || 'thin'} c={browC} />
      <path d="M50 55C49 58 47 60 48 61C49 61.6 51 61.6 52 61" stroke={shade(skin, -0.3)} strokeWidth="1.3" fill="none" strokeLinecap="round" />
      {look.facial && <Facial f={look.facial} c={look.hair === 'bald' ? '#5b4636' : look.hairColor} />}
      <Mouth m={look.mouth || 'smile'} lip={lip} />
      {!hatHidesHair && <FrontHair s={look.hair} c={look.hairColor} />}
      {hatHidesHair && (look.hair === 'long' || look.hair === 'wavy' || look.hair === 'bob' || look.hair === 'locs' || look.hair === 'curly') &&
        <g fill={look.hairColor}><path d="M28 42C27 50 28 56 30 60C31 52 32 46 34 42Z" /><path d="M72 42C73 50 72 56 70 60C69 52 68 46 66 42Z" /></g>}
      {look.glasses && <Glasses g={look.glasses} />}
      {look.hat && <Hat h={look.hat} c={look.hatColor || '#3b4a6b'} />}
    </svg>
  );
});
