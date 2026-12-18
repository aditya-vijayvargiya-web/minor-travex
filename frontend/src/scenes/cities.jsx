/* Featured city scenes: original compositions of recognisable landmarks, each in its own colour
   mood. Simplified illustrations, not architectural drawings. */
import { Frame, Sky, Sun, Cloud, Birds, Boat, Palm, Pine, archPath, W, H } from './parts';

/* ------------------------------ Jaipur ------------------------------------ */
// Hawa Mahal: stepped honeycomb façade of small arched windows.
function HawaMahal({ cx = 1000, base = 880 }) {
  const tiers = [
    { w: 760, h: 120 }, { w: 680, h: 100 }, { w: 580, h: 92 }, { w: 460, h: 84 }, { w: 320, h: 78 },
  ];
  let y = base;
  const out = [];
  tiers.forEach((t, i) => {
    const top = y - t.h;
    const x0 = cx - t.w / 2;
    out.push(<rect key={`t${i}`} x={x0} y={top} width={t.w} height={t.h} fill={i % 2 ? '#E7907F' : '#DD7C6B'} />);
    // crenellated cornice
    out.push(<rect key={`c${i}`} x={x0 - 8} y={top - 10} width={t.w + 16} height={12} fill="#F6D5C4" />);
    const n = Math.floor(t.w / 46);
    const gap = t.w / n;
    for (let k = 0; k < n; k += 1) {
      const wx = x0 + k * gap + gap * 0.2;
      const ww = gap * 0.6;
      out.push(<path key={`w${i}-${k}`} d={archPath(wx, top + t.h * 0.22, ww, t.h * 0.6)} fill="#A84B44" />);
      out.push(<path key={`b${i}-${k}`} d={`M${wx - 3} ${top + t.h * 0.86} h${ww + 6}`} stroke="#F6D5C4" strokeWidth="4" />);
    }
    y = top - 10;
  });
  // crown domes
  [-110, -40, 30, 100].map((dx) => out.push(<path key={`d${dx}`} d={`M${cx + dx - 26} ${y} q26 -56 52 0 z`} fill="#DD7C6B" />));
  out.push(<path key="spire" d={`M${cx - 6} ${y - 40} h12 l-6 -30 z`} fill="#F6D5C4" />);
  return <g>{out}</g>;
}

export function Jaipur({ title }) {
  return (
    <Frame title={title}>
      <Sky id="sky-jai" top="#FFE3D6" mid="#F9C9B8" bottom="#F2AE9C" />
      <g data-rise><Sun x={380} y={230} r={72} fill="#FFF1E6" glow="#FFD3C2" /></g>
      <g data-depth="0.08" data-drift>
        <g transform="translate(1260 170) rotate(14)"><path d="M0 -30 L24 0 L0 30 L-24 0 Z" fill="#B4461A" /><path d="M0 30 q10 34 -6 70" stroke="#5A2E2A" strokeWidth="2" fill="none" /></g>
        <g transform="translate(660 120) rotate(-10) scale(0.7)"><path d="M0 -30 L24 0 L0 30 L-24 0 Z" fill="#F26A2E" /></g>
      </g>
      {/* Aravalli ridge with Amber Fort ramparts */}
      <g data-depth="0.15">
        <path d="M0 520 C200 430 360 470 520 400 C700 330 880 420 1060 380 C1260 340 1420 420 1600 380 L1600 900 L0 900 Z" fill="#E4A08F" />
        <path d="M120 470 L300 440 L480 410 L620 380" fill="none" stroke="#C97A68" strokeWidth="10" strokeDasharray="14 6" />
        <g fill="#C97A68">
          <rect x="560" y="330" width="230" height="80" /><rect x="600" y="300" width="150" height="34" />
          <path d="M610 300 q20 -34 40 0 z M700 300 q20 -34 40 0 z" />
          {[570, 600, 630, 660, 690, 720, 750].map((x) => <rect key={x} x={x} y={322} width="14" height="10" />)}
        </g>
      </g>
      <g data-depth="0.38" fill="#D98C7B">
        {/* Old-city rooftops and chhatris */}
        <path d="M0 640 h1600 v260 h-1600 z" />
        {[60, 220, 400, 1460, 1300].map((x) => <g key={x}><rect x={x} y={590} width="110" height="60" /><path d={`M${x + 20} 590 q35 -50 70 0 z`} /></g>)}
      </g>
      <g data-depth="0.25"><Birds x={1150} y={330} s={0.9} stroke="#7A3A33" /></g>
      <g data-depth="0.7"><HawaMahal cx={1010} base={900} /></g>
      <g data-depth="0.9" fill="#A84B44"><path d="M0 860 C200 840 300 880 420 900 L0 900 Z" /></g>
    </Frame>
  );
}

/* ------------------------------ Varanasi ---------------------------------- */
const shikhara = (x, base, w, h) => `M${x - w / 2} ${base} L${x - w / 2} ${base - h * 0.35} C${x - w / 2} ${base - h * 0.8} ${x - w * 0.12} ${base - h * 0.95} ${x} ${base - h} C${x + w * 0.12} ${base - h * 0.95} ${x + w / 2} ${base - h * 0.8} ${x + w / 2} ${base - h * 0.35} L${x + w / 2} ${base} Z`;

export function Varanasi({ title }) {
  return (
    <Frame title={title}>
      <Sky id="sky-var" top="#FFE7C8" mid="#FBCF96" bottom="#F2B26E" />
      <g data-rise><Sun x={1240} y={300} r={80} fill="#FFF3DD" glow="#FFD69B" /></g>
      <g data-depth="0.1"><Birds x={1000} y={200} s={1} stroke="#6A4227" /></g>
      {/* Far haze of the old city */}
      <g data-depth="0.15" fill="#E9B27C">
        {[[40, 120], [170, 150], [300, 110], [430, 170], [560, 130], [690, 160], [820, 120], [950, 150], [1080, 110], [1210, 140], [1340, 120], [1470, 160]].map(([x, h]) => <rect key={x} x={x} y={430 - h} width="118" height={h + 40} />)}
      </g>
      {/* Temples and riverfront buildings */}
      <g data-depth="0.35" fill="#C98146">
        <rect x="0" y="420" width={W} height="160" />
        <path d={shikhara(300, 430, 120, 220)} /><path d={shikhara(420, 430, 80, 150)} />
        <path d={shikhara(980, 430, 140, 250)} /><path d={shikhara(1110, 430, 90, 170)} />
        <rect x="560" y="330" width="220" height="100" /><path d="M600 330 q30 -40 60 0 z M680 330 q30 -40 60 0 z" />
        <rect x="1300" y="340" width="200" height="90" />
        <g fill="#F7DFC2" opacity="0.5">{[40, 140, 240, 560, 640, 720, 1300, 1380, 1460].map((x) => <rect key={x} x={x} y={470} width="30" height="44" rx="15" />)}</g>
        <path d="M300 210 v-30 l20 10 -20 10" fill="#E9765A" /><path d="M980 180 v-30 l20 10 -20 10" fill="#E9765A" />
      </g>
      {/* Ghat steps */}
      <g data-depth="0.5">
        <path d="M0 580 h1600 v100 h-1600 z" fill="#B06F3E" />
        {Array.from({ length: 7 }, (_, i) => <rect key={i} x="0" y={590 + i * 14} width={W} height="4" fill="#8E5530" opacity="0.6" />)}
        {[200, 520, 860, 1180, 1460].map((x) => <g key={x} fill="#F26A2E"><path d={`M${x} 588 v-40`} stroke="#5A3B2A" strokeWidth="4" /><path d={`M${x - 46} 552 q46 -46 92 0 z`} /></g>)}
      </g>
      {/* The Ganga */}
      <g data-depth="0.65">
        <rect y="680" width={W} height="220" fill="#D9A15E" />
        <rect y="680" width={W} height="220" fill="#C7894A" opacity="0.4" />
      </g>
      <g data-depth="0.7" data-wave fill="none" stroke="#FFF1DE" strokeWidth="5" strokeLinecap="round" opacity="0.55">
        <path d="M100 740 q40 -12 80 0 q40 12 80 0" /><path d="M700 780 q40 -12 80 0 q40 12 80 0" /><path d="M1240 730 q40 -12 80 0" /><path d="M400 840 q40 -12 80 0 q40 12 80 0" />
      </g>
      {/* Floating diyas */}
      <g data-depth="0.72" data-wave fill="#FFB25C">{[620, 660, 1020, 1060, 1100].map((x, i) => <circle key={x} cx={x} cy={800 + (i % 2) * 18} r="6" />)}</g>
      <g data-depth="0.8" data-bob><Boat x={420} y={770} s={1.1} hull="#5A3B2A" /></g>
      <g data-depth="0.85" data-bob><Boat x={1180} y={830} s={1.3} hull="#6B4A32" /></g>
    </Frame>
  );
}

/* ------------------------------- Delhi ------------------------------------ */
function QutubMinar({ x = 300, base = 760, h = 560 }) {
  const bands = 5;
  const out = [];
  for (let i = 0; i < bands; i += 1) {
    const y1 = base - (h / bands) * i;
    const y2 = base - (h / bands) * (i + 1);
    const w1 = 92 - i * 12;
    const w2 = 92 - (i + 1) * 12;
    out.push(<path key={i} d={`M${x - w1 / 2} ${y1} L${x - w2 / 2} ${y2} L${x + w2 / 2} ${y2} L${x + w1 / 2} ${y1} Z`} fill={i % 2 ? '#C9764F' : '#B5603F'} />);
    out.push(<rect key={`b${i}`} x={x - w2 / 2 - 10} y={y2 - 6} width={w2 + 20} height="10" fill="#EFD3BC" />);
    for (let f = -2; f <= 2; f += 1) out.push(<path key={`f${i}${f}`} d={`M${x + (f * w1) / 6} ${y1} L${x + (f * w2) / 6} ${y2}`} stroke="#8E4A30" strokeWidth="2" opacity="0.5" />);
  }
  out.push(<path key="top" d={`M${x - 14} ${base - h - 4} q14 -30 28 0 z`} fill="#B5603F" />);
  return <g>{out}</g>;
}

function HumayunsTomb({ cx = 860, base = 760 }) {
  return (
    <g>
      <rect x={cx - 300} y={base - 110} width="600" height="110" fill="#C0704C" />
      <rect x={cx - 220} y={base - 260} width="440" height="150" fill="#D48A62" />
      <path d={`M${cx - 130} ${base - 260} C${cx - 140} ${base - 420} ${cx + 140} ${base - 420} ${cx + 130} ${base - 260} Z`} fill="#F4E8DE" />
      <path d={`M${cx} ${base - 395} v-40`} stroke="#B98A54" strokeWidth="6" /><circle cx={cx} cy={base - 438} r="7" fill="#B98A54" />
      {[-190, 190].map((dx) => <g key={dx}><rect x={cx + dx - 26} y={base - 300} width="52" height="40" fill="#D48A62" /><path d={`M${cx + dx - 30} ${base - 300} q30 -46 60 0 z`} fill="#F4E8DE" /></g>)}
      <g fill="#8E4A30" opacity="0.55">
        <path d={archPath(cx - 60, base - 240, 120, 130)} />
        {[-260, -170, 110, 200].map((dx) => <path key={dx} d={archPath(cx + dx, base - 92, 60, 80)} />)}
        {[-170, 110].map((dx) => <path key={`u${dx}`} d={archPath(cx + dx, base - 230, 60, 100)} />)}
      </g>
    </g>
  );
}

function IndiaGate({ cx = 1320, base = 840 }) {
  return (
    <g fill="#C27B4A">
      <rect x={cx - 150} y={base - 330} width="300" height="330" />
      <rect x={cx - 170} y={base - 360} width="340" height="40" />
      <rect x={cx - 130} y={base - 400} width="260" height="40" />
      <path d={`M${cx - 70} ${base - 410} h140 l-20 -26 h-100 z`} />
      <path d={archPath(cx - 70, base - 250, 140, 250)} fill="#FBE3CF" />
      <rect x={cx - 170} y={base - 300} width="340" height="10" fill="#E6B58F" />
    </g>
  );
}

export function Delhi({ title }) {
  return (
    <Frame title={title}>
      <Sky id="sky-del" top="#FFE8D8" mid="#F8D0B8" bottom="#EEB696" />
      <g data-rise><Sun x={600} y={210} r={66} /></g>
      <g data-depth="0.08" data-drift><Cloud x={1100} y={150} s={0.9} o={0.7} /><Cloud x={180} y={120} s={0.7} o={0.6} /></g>
      <g data-depth="0.15"><path d="M0 600 C400 560 800 590 1200 560 C1400 548 1500 570 1600 560 L1600 900 L0 900 Z" fill="#E5B699" /></g>
      <g data-depth="0.22"><QutubMinar x={260} base={780} h={540} /></g>
      <g data-depth="0.4"><HumayunsTomb cx={820} base={790} /></g>
      <g data-depth="0.3"><Birds x={1040} y={260} s={1} stroke="#6A3A28" /></g>
      <g data-depth="0.6"><path d="M0 790 h1600 v110 h-1600 z" fill="#B5543C" /><rect y="790" width={W} height="12" fill="#D9805F" /></g>
      <g data-depth="0.72"><IndiaGate cx={1330} base={850} /></g>
      <g data-depth="0.92" fill="#7E3A28"><path d="M0 860 C300 850 600 880 900 870 C1200 860 1400 880 1600 870 L1600 900 L0 900 Z" /></g>
    </Frame>
  );
}

/* ------------------------------- Mumbai ----------------------------------- */
function GatewayOfIndia({ cx = 520, base = 700 }) {
  return (
    <g>
      <rect x={cx - 260} y={base - 300} width="520" height="300" fill="#C9A27E" />
      <path d={archPath(cx - 90, base - 250, 180, 250)} fill="#2E5E54" />
      {[-210, 130].map((dx) => <path key={dx} d={archPath(cx + dx, base - 170, 80, 170)} fill="#2E5E54" opacity="0.85" />)}
      <rect x={cx - 280} y={base - 330} width="560" height="34" fill="#B88F6A" />
      {[-250, -120, 90, 220].map((dx) => (
        <g key={dx} fill="#C9A27E"><rect x={cx + dx} y={base - 400} width="30" height="74" /><path d={`M${cx + dx - 6} ${base - 400} q21 -36 42 0 z`} /></g>
      ))}
      <g fill="#DCC2A6" opacity="0.6">{Array.from({ length: 9 }, (_, i) => <rect key={i} x={cx - 240 + i * 60} y={base - 322} width="24" height="16" />)}</g>
    </g>
  );
}

export function Mumbai({ title }) {
  return (
    <Frame title={title}>
      <Sky id="sky-mum" top="#FFE6D6" mid="#F8C9AE" bottom="#EFA987" />
      <g data-rise><Sun x={1240} y={380} r={90} fill="#FFF0E2" glow="#FFC9A6" /></g>
      <g data-depth="0.08" data-drift><Cloud x={360} y={150} s={1} o={0.7} /><Cloud x={980} y={110} s={0.8} o={0.6} /></g>
      {/* Marine Drive skyline across the bay */}
      <g data-depth="0.18">
        <g fill="#9FBFAF">{[[820, 120], [880, 170], [950, 140], [1020, 210], [1090, 160], [1160, 240], [1230, 190], [1300, 150], [1370, 220], [1440, 170], [1510, 200], [1560, 140]].map(([x, h]) => <rect key={x} x={x} y={520 - h} width="58" height={h} />)}</g>
        <path d="M780 520 C1000 540 1300 540 1600 520 L1600 530 L780 530 Z" fill="#F7E2CC" />
        <g fill="#FFE6A8">{Array.from({ length: 26 }, (_, i) => <circle key={i} cx={800 + i * 31} cy={524 + Math.sin(i / 4) * 3} r="3.5" />)}</g>
      </g>
      <g data-depth="0.3"><rect y="530" width={W} height="370" fill="#2E7D6B" /></g>
      <g data-depth="0.4" data-wave fill="none" stroke="#DCEDE6" strokeWidth="5" strokeLinecap="round" opacity="0.55">
        <path d="M900 600 q40 -12 80 0 q40 12 80 0" /><path d="M1260 640 q40 -12 80 0" /><path d="M200 780 q40 -12 80 0 q40 12 80 0" /><path d="M1100 760 q40 -12 80 0 q40 12 80 0" />
      </g>
      <g data-depth="0.55"><path d="M0 700 h900 v30 h-900 z" fill="#8F7A62" /><GatewayOfIndia cx={420} base={702} /></g>
      <g data-depth="0.6" data-bob><Boat x={1000} y={700} s={0.9} hull="#5A3B2A" sail="#E07B4F" /></g>
      <g data-depth="0.75" data-bob><Boat x={1340} y={820} s={1.2} hull="#7A4A2A" sail="#FFF1DE" /></g>
      <g data-depth="0.8" data-bob><Boat x={640} y={840} s={1.1} hull="#3E2A20" /></g>
    </Frame>
  );
}

/* ------------------------------ Bengaluru --------------------------------- */
// Lalbagh Botanical Garden Glasshouse & Vidhana Soudha skyline among leafy canopies.
export function Bengaluru({ title }) {
  return (
    <Frame title={title}>
      <Sky id="sky-blr" top="#EDF6E5" mid="#DDF0CC" bottom="#C6E4B0" />
      <g data-rise><Sun x={420} y={240} r={74} fill="#FFF9EA" glow="#E8F4CD" /></g>
      <g data-depth="0.1" data-drift><Cloud x={1150} y={160} s={0.95} o={0.8} /><Cloud x={280} y={140} s={0.7} o={0.7} /></g>
      <g data-depth="0.2"><Birds x={940} y={250} s={0.95} stroke="#2E4A24" /></g>
      {/* Distant Cubbon canopy */}
      <g data-depth="0.3" fill="#8DB874">
        <path d="M0 640 C240 570 460 610 720 580 C1020 545 1280 600 1600 570 L1600 900 L0 900 Z" />
      </g>
      {/* Vidhana Soudha domes silhouette on left */}
      <g data-depth="0.45" fill="#A9B89C">
        <rect x="140" y="540" width="420" height="140" />
        <rect x="240" y="490" width="220" height="50" />
        <path d="M295 490 q55 -70 110 0 z" />
        {[175, 225, 435, 485].map((dx) => <path key={dx} d={`M${dx} 540 q20 -28 40 0 z`} />)}
      </g>
      {/* Lalbagh Glasshouse */}
      <g data-depth="0.65">
        <rect x="650" y="560" width="660" height="220" fill="#E4EFE0" stroke="#4D7838" strokeWidth="10" />
        <path d="M770 560 C770 420 1190 420 1190 560 Z" fill="#F2F8EC" stroke="#4D7838" strokeWidth="10" />
        <path d="M980 415 v-30" stroke="#4D7838" strokeWidth="8" />
        {[720, 810, 900, 990, 1080, 1170].map((x) => (
          <path key={x} d={archPath(x, 600, 56, 175)} fill="#B6D29E" opacity="0.7" />
        ))}
        <rect x="620" y="775" width="720" height="24" fill="#5B8C3E" />
      </g>
      {/* Rain-tree lawn foreground */}
      <g data-depth="0.88" fill="#467230">
        <path d="M0 780 C340 740 720 800 1100 770 C1340 750 1480 775 1600 765 L1600 900 L0 900 Z" />
        <circle cx="150" cy="700" r="105" fill="#5B8C3E" /><circle cx="240" cy="720" r="85" fill="#4E7D34" />
        <circle cx="1450" cy="710" r="115" fill="#5B8C3E" /><circle cx="1350" cy="740" r="85" fill="#4E7D34" />
      </g>
    </Frame>
  );
}

/* ------------------------------- Kolkata ---------------------------------- */
// Victoria Memorial marble domes & Howrah Bridge across the Hooghly River.
export function Kolkata({ title }) {
  return (
    <Frame title={title}>
      <Sky id="sky-kol" top="#FFF0D4" mid="#FADFA9" bottom="#F3C57E" />
      <g data-rise><Sun x={1220} y={250} r={78} fill="#FFF7E4" glow="#FFE2AC" /></g>
      <g data-depth="0.1" data-drift><Cloud x={340} y={140} s={0.9} o={0.75} /></g>
      {/* Distant Howrah Bridge steel truss on left */}
      <g data-depth="0.22" stroke="#9B7538" strokeWidth="7" fill="none" opacity="0.65">
        <path d="M40 590 L220 350 L440 350 L620 590" />
        <path d="M220 350 V590 M440 350 V590 M130 470 L330 350 L530 470" />
        <line x1="0" y1="540" x2="660" y2="540" strokeWidth="10" />
      </g>
      {/* Victoria Memorial central white marble hall */}
      <g data-depth="0.55">
        <rect x="640" y="490" width="760" height="190" fill="#FBF4E6" />
        <rect x="870" y="380" width="300" height="120" fill="#F3E5CA" />
        <path d="M895 380 C895 220 1145 220 1145 380 Z" fill="#FFFDF7" />
        <path d="M1020 220 v-38" stroke="#D69A2D" strokeWidth="6" />
        <circle cx="1020" cy="176" r="8" fill="#D69A2D" />
        {[700, 1300].map((cx) => (
          <g key={cx}>
            <rect x={cx - 46} y="430" width="92" height="65" fill="#F3E5CA" />
            <path d={`M${cx - 42} 430 q42 -66 84 0 z`} fill="#FFFDF7" />
          </g>
        ))}
        {[720, 810, 995, 1180, 1265].map((x) => (
          <path key={x} d={archPath(x, 540, 48, 120)} fill="#C79F5B" opacity="0.6" />
        ))}
      </g>
      {/* Hooghly River & yellow taxi pier band */}
      <g data-depth="0.7">
        <rect y="675" width={W} height="225" fill="#C98A3A" opacity="0.85" />
        <g data-wave fill="none" stroke="#FFF4DC" strokeWidth="5" strokeLinecap="round" opacity="0.55">
          <path d="M180 760 q40 -10 80 0 q40 10 80 0" /><path d="M880 790 q40 -10 80 0" /><path d="M1260 740 q36 -10 72 0" />
        </g>
      </g>
      <g data-depth="0.82" data-bob><Boat x={460} y={760} s={1.15} hull="#5A3B2A" /></g>
      <g data-depth="0.85"><Birds x={780} y={210} s={0.95} stroke="#734E1E" /></g>
    </Frame>
  );
}

/* -------------------------------- Kochi ----------------------------------- */
// Chinese cantilevered fishing nets along Fort Kochi's Arabian Sea coast.
export function Kochi({ title }) {
  return (
    <Frame title={title}>
      <Sky id="sky-koc" top="#FFE6CE" mid="#F7CCA8" bottom="#EBB28B" />
      <g data-rise><Sun x={380} y={380} r={96} fill="#FFF2DF" glow="#FFD2AB" /></g>
      <g data-depth="0.1" data-drift><Cloud x={1080} y={150} s={0.95} o={0.75} /></g>
      <g data-depth="0.25"><Birds x={660} y={240} s={1} stroke="#5B3926" /></g>
      {/* Harbour water */}
      <g data-depth="0.4">
        <rect y="550" width={W} height="350" fill="#3F8F6B" />
        <g data-wave fill="none" stroke="#E1F0E6" strokeWidth="5" strokeLinecap="round" opacity="0.55">
          <path d="M140 620 q40 -12 80 0 q40 12 80 0" /><path d="M980 650 q40 -12 80 0" /><path d="M520 790 q40 -12 80 0 q40 12 80 0" />
        </g>
      </g>
      {/* Cantilevered Chinese fishing nets */}
      <g data-depth="0.65" stroke="#4D3222" strokeLinecap="round" fill="none">
        {[580, 1080].map((bx, i) => (
          <g key={bx}>
            <line x1={bx} y1="740" x2={bx + 150} y2="330" strokeWidth="14" />
            <line x1={bx + 80} y1="680" x2={bx - 130} y2="410" strokeWidth="11" />
            <line x1={bx + 150} y1="330" x2={bx - 160} y2="560" strokeWidth="8" />
            <path d={`M${bx - 160} 560 Q${bx - 50} ${650 + i * 20} ${bx + 70} 590`} stroke="#E1F0E6" strokeWidth="5" fill="#E1F0E6" fillOpacity="0.32" />
            <circle cx={bx + 45} cy="720" r="16" fill="#4D3222" />
          </g>
        ))}
      </g>
      {/* Shore and palms */}
      <g data-depth="0.82">
        <path d="M0 730 C420 700 840 760 1600 720 L1600 900 L0 900 Z" fill="#8C6345" />
        <Palm x={170} y={760} h={310} lean={1.2} />
        <Palm x={1440} y={750} h={280} lean={-1} />
      </g>
      <g data-depth="0.88" data-bob><Boat x={820} y={660} s={0.95} hull="#5A3B2A" sail="#FFF1DE" /></g>
    </Frame>
  );
}

/* ------------------------------- Guwahati --------------------------------- */
// Kamakhya domes on Nilachal Hill beside the Brahmaputra and Peacock Island.
export function Guwahati({ title }) {
  return (
    <Frame title={title}>
      <Sky id="sky-guw" top="#EAF4E6" mid="#D7EAD2" bottom="#BFE0BA" />
      <g data-rise><Sun x={1220} y={230} r={74} fill="#FFF8E6" glow="#E1F0CE" /></g>
      <g data-depth="0.1" data-drift><Cloud x={420} y={140} s={0.95} o={0.8} /></g>
      {/* Nilachal green ridges */}
      <g data-depth="0.22" fill="#8FB887"><path d="M0 540 C320 430 620 480 960 400 C1240 335 1420 420 1600 380 L1600 900 L0 900 Z" /></g>
      {/* Kamakhya Nilachal Beehive Dome */}
      <g data-depth="0.42" fill="#A56442">
        <rect x="290" y="420" width="220" height="140" />
        <path d="M310 420 C320 265 480 265 490 420 Z" fill="#C47D54" />
        <circle cx="400" cy="278" r="14" fill="#F2C86B" />
        <rect x="500" y="455" width="120" height="105" />
        <path d="M510 455 q50 -80 100 0 z" fill="#C47D54" />
      </g>
      {/* Wide Brahmaputra */}
      <g data-depth="0.6">
        <rect y="585" width={W} height="315" fill="#4F8A5B" />
        <g data-wave fill="none" stroke="#E2EEDF" strokeWidth="5" strokeLinecap="round" opacity="0.5">
          <path d="M180 680 q50 -14 100 0 q50 14 100 0" /><path d="M1040 730 q45 -12 90 0" /><path d="M560 820 q50 -14 100 0" />
        </g>
      </g>
      {/* Umananda Peacock Island */}
      <g data-depth="0.72">
        <path d="M840 650 C960 560 1160 560 1280 650 Z" fill="#325E3B" />
        <rect x="1030" y="535" width="76" height="60" fill="#DFD5C5" />
        <path d="M1035 535 q33 -52 66 0 z" fill="#C47D54" />
      </g>
      <g data-depth="0.82" data-bob><Boat x={680} y={760} s={1.05} hull="#5A3B2A" /></g>
      <g data-depth="0.9"><Birds x={760} y={240} s={0.9} stroke="#284A2F" /></g>
    </Frame>
  );
}

/* ------------------------------- Srinagar --------------------------------- */
// Dal Lake, shikara boat, chinar silhouette and Zabarwan snow peaks.
export function Srinagar({ title }) {
  return (
    <Frame title={title}>
      <Sky id="sky-sri" top="#FFE6D6" mid="#F6CBB4" bottom="#E8AE92" />
      <g data-rise><Sun x={780} y={260} r={74} fill="#FFF2E6" glow="#FFD2B8" /></g>
      <g data-depth="0.1" data-drift><Cloud x={340} y={130} s={0.85} o={0.75} /><Cloud x={1280} y={150} s={0.95} o={0.75} /></g>
      {/* Zabarwan snowy mountain backdrop */}
      <g data-depth="0.2">
        <path d="M0 540 L260 320 L480 440 L760 270 L1020 430 L1320 300 L1600 480 L1600 900 L0 900 Z" fill="#C48870" />
        <path d="M760 270 L820 330 L760 315 L700 335 Z M1320 300 L1375 352 L1315 338 L1265 355 Z M260 320 L312 370 L256 355 L210 374 Z" fill="#FFF5ED" />
      </g>
      {/* Mughal terraced shore */}
      <g data-depth="0.45" fill="#9A5138">
        <path d="M0 540 h1600 v80 h-1600 z" />
        {[120, 320, 1260, 1460].map((x) => <Pine key={x} x={x} y={550} h={145} fill="#5E3629" />)}
      </g>
      {/* Dal Lake */}
      <g data-depth="0.6">
        <rect y="610" width={W} height="290" fill="#7FA0A8" />
        <rect y="610" width={W} height="290" fill="#E6B89A" opacity="0.28" />
        <g data-wave fill="none" stroke="#FFF4EB" strokeWidth="4" strokeLinecap="round" opacity="0.6">
          <path d="M220 700 q40 -10 80 0 q40 10 80 0" /><path d="M1060 760 q40 -10 80 0" /><path d="M560 840 q40 -10 80 0" />
        </g>
      </g>
      {/* Shikara & Houseboat */}
      <g data-depth="0.72" fill="#6E3B28">
        <rect x="140" y="545" width="320" height="72" rx="8" />
        <path d="M120 545 h360 l-20 -26 h-320 z" fill="#C46E4A" />
        <g fill="#FFF1E4">{[180, 240, 300, 360].map((x) => <rect key={x} x={x} y="565" width="34" height="32" rx="4" />)}</g>
      </g>
      <g data-depth="0.85" data-bob>
        <g transform="translate(1060 760)">
          <path d="M-120 0 L130 0 L80 28 L-80 28 Z" fill="#4A2B1D" />
          <path d="M-40 0 L-30 -60 L50 -60 L60 0 Z" fill="#C85D3B" />
          <line x1="-28" y1="-60" x2="48" y2="-60" stroke="#FFF1E4" strokeWidth="6" />
        </g>
      </g>
    </Frame>
  );
}

/* ------------------------------- Lucknow ---------------------------------- */
// Rumi Darwaza ornate Awadhi arch & Bara Imambara chhatris.
export function Lucknow({ title }) {
  return (
    <Frame title={title}>
      <Sky id="sky-lko" top="#FFEAD8" mid="#F7D2B8" bottom="#EEB492" />
      <g data-rise><Sun x={400} y={230} r={74} fill="#FFF4E6" glow="#FFD6BA" /></g>
      <g data-depth="0.1" data-drift><Cloud x={1120} y={145} s={0.9} o={0.75} /></g>
      <g data-depth="0.22"><Birds x={1020} y={240} s={0.95} stroke="#5E3B2B" /></g>
      {/* Distant Bara Imambara courtyard skyline */}
      <g data-depth="0.38" fill="#D5966A">
        <rect x="100" y="560" width="1400" height="220" />
        {[240, 440, 1160, 1360].map((x) => (
          <g key={x}>
            <rect x={x - 32} y="490" width="64" height="70" />
            <path d={`M${x - 36} 490 q36 -56 72 0 z`} />
          </g>
        ))}
      </g>
      {/* Central Rumi Darwaza Archway */}
      <g data-depth="0.68">
        <rect x="520" y="370" width="560" height="440" fill="#C27B4A" />
        <rect x="480" y="340" width="640" height="36" fill="#AA663A" />
        <path d={archPath(660, 445, 280, 365)} fill="#FBE6D4" />
        <path d={archPath(686, 472, 228, 338)} fill="#F4C7A6" opacity="0.6" />
        {/* Upper Octagonal Chhatri & Ornate Petals */}
        <rect x="740" y="255" width="120" height="86" fill="#C27B4A" />
        <path d="M726 255 C740 165 860 165 874 255 Z" fill="#E8B792" />
        <path d="M800 175 v-34" stroke="#8C4F28" strokeWidth="6" />
        {[-210, 210].map((dx) => (
          <g key={dx} fill="#AA663A">
            <rect x={800 + dx - 28} y="295" width="56" height="50" />
            <path d={`M${800 + dx - 32} 295 q32 -44 64 0 z`} fill="#E8B792" />
            <path d={archPath(800 + dx - 24, 530, 48, 130)} fill="#945530" />
          </g>
        ))}
      </g>
      <g data-depth="0.9" fill="#8C4F28"><rect y="805" width={W} height="95" /></g>
    </Frame>
  );
}

export const CITY_SCENES = {
  jaipur: Jaipur,
  varanasi: Varanasi,
  delhi: Delhi,
  mumbai: Mumbai,
  bengaluru: Bengaluru,
  kolkata: Kolkata,
  kochi: Kochi,
  guwahati: Guwahati,
  srinagar: Srinagar,
  lucknow: Lucknow,
};
