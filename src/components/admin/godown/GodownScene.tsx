import Link from "next/link";
import type { GodownNextAction, GodownPlace } from "@/lib/godownHome";
import { Count } from "./Count";

const MAX_PLACES = 6;

interface Props {
  homeName: string;
  sources: string[];
  available: number | null;
  incoming: number;
  outgoing: number;
  destinations: (GodownPlace & { sending: number })[];
  next: GodownNextAction | null;
  links: { incoming: string; inventory: string; tasks: string };
}

function Box({ x, y }: { x: number; y: number }) {
  return (
    <g transform={`translate(${x} ${y})`}>
      <rect width="14" height="11" fill="#d5b359" stroke="#a07a1f" strokeWidth="1" />
      <path d="M0 4h14" stroke="#a07a1f" strokeWidth="1" />
    </g>
  );
}

function SourceGodown({ code }: { code: string }) {
  return (
    <svg viewBox="0 0 150 112" className="gd-art" aria-hidden="true">
      <rect x="18" y="44" width="114" height="66" fill="#fff" stroke="#dccbbd" strokeWidth="1.5" />
      <path d="M6 48 75 4l69 44z" fill="#ebe8ee" stroke="#25242b" strokeWidth="2.5" strokeLinejoin="round" />
      <rect x="57" y="24" width="36" height="17" rx="3" fill="#25242b" />
      <text x="75" y="37" textAnchor="middle" fontSize="12" fontWeight="700" fill="#fff">{code}</text>
      <rect x="47" y="64" width="56" height="46" fill="#f1ece8" stroke="#25242b" strokeWidth="1.5" />
      <path d="M47 76h56M47 88h56M47 100h56" stroke="#dccbbd" strokeWidth="2" />
    </svg>
  );
}

function HomeGodown({ boxes, code }: { boxes: number; code: string }) {
  return (
    <svg viewBox="0 0 230 160" className="gd-art" aria-hidden="true">
      <rect x="16" y="62" width="198" height="96" fill="#fffaf0" stroke="#a07a1f" strokeWidth="2" />
      <path d="M2 66 115 2l113 64z" fill="#f8eed3" stroke="#a07a1f" strokeWidth="3" strokeLinejoin="round" />
      <path d="M44 52 115 12l71 40" fill="none" stroke="#e9cf86" strokeWidth="2" />
      <rect x="89" y="28" width="52" height="22" rx="4" fill="#25242b" />
      <text x="115" y="44" textAnchor="middle" fontSize="14" fontWeight="700" fill="#d5b359">{code}</text>
      <rect x="52" y="82" width="126" height="76" fill="#3a3841" />
      <rect className="gd-lit" x="52" y="82" width="126" height="76" fill="#d5b359" opacity=".16" />
      <path d="M56 110h118M56 140h118" stroke="#a07a1f" strokeWidth="3" />
      {Array.from({ length: boxes }, (_, i) => <Box key={i} x={60 + (i % 8) * 14} y={i < 8 ? 98 : 128} />)}
    </svg>
  );
}

function Shop() {
  return (
    <svg viewBox="0 0 72 64" className="gd-art" aria-hidden="true">
      <rect x="4" y="20" width="64" height="44" fill="#fff" stroke="#dccbbd" strokeWidth="1.5" />
      <path d="M0 2h72l-3 18H3z" fill="#7b1e3a" />
      <path d="M12 2v18M24 2v18M36 2v18M48 2v18M60 2v18" stroke="#fff" strokeWidth="2" opacity=".7" />
      <rect x="28" y="38" width="16" height="26" fill="#f6e4ea" stroke="#7b1e3a" strokeWidth="1.2" />
      <rect x="10" y="30" width="14" height="12" fill="#f8eed3" />
      <rect x="48" y="30" width="14" height="12" fill="#f8eed3" />
    </svg>
  );
}

function Website() {
  return (
    <svg viewBox="0 0 72 64" className="gd-art" aria-hidden="true">
      <rect x="6" y="8" width="60" height="42" rx="4" fill="#25242b" />
      <rect x="10" y="12" width="52" height="34" fill="#f8eed3" />
      <path d="M24 20h4l4 13h13l4-9H30" fill="none" stroke="#a07a1f" strokeWidth="2.4" strokeLinejoin="round" />
      <circle cx="34" cy="38" r="2.4" fill="#a07a1f" />
      <circle cx="44" cy="38" r="2.4" fill="#a07a1f" />
      <path d="M0 50h72l-6 8H6z" fill="#3a3841" />
    </svg>
  );
}

function Truck({ out }: { out?: boolean }) {
  const body = out ? "#7b1e3a" : "#25242b";
  return (
    <svg viewBox="0 0 104 44" className={out ? "gd-vehicle gd-vehicle-out" : "gd-vehicle"} aria-hidden="true">
      <rect x="1" y="1" width="72" height="30" rx="3" fill="#fff" stroke={body} strokeWidth="2" />
      <Box x={8} y={11} /><Box x={26} y={11} /><Box x={44} y={11} />
      <path d="M73 8h16l10 12v11H73z" fill={out ? body : "#d5b359"} stroke={body} strokeWidth="2" strokeLinejoin="round" />
      <circle className="gd-wheel" cx="18" cy="35" r="7" fill="#25242b" stroke="#fff" strokeWidth="2" strokeDasharray="4 3" />
      <circle className="gd-wheel" cx="84" cy="35" r="7" fill="#25242b" stroke="#fff" strokeWidth="2" strokeDasharray="4 3" />
    </svg>
  );
}

/** Short label in the picture; the full sentence is on the card and in the tooltip. */
function Pointer({ next }: { next: GodownNextAction }) {
  const text = next.lane === "arriving" ? "Start here" : next.task.issue ? "Check first" : "Next";
  return (
    <span className="gd-pointer" aria-hidden="true" title={next.text}>
      <span className="gd-pointer-text">{text}</span>
      <svg viewBox="0 0 26 30" width="22" height="26"><path d="M13 30 2 16h7V0h8v16h7z" fill="#d5b359" stroke="#a07a1f" strokeWidth="1.5" strokeLinejoin="round" /></svg>
    </span>
  );
}

function shortCode(name: string) {
  const number = name.match(/\d+$/);
  return number ? "G" + number[0] : name.slice(0, 3).toUpperCase();
}

/**
 * The godown yard drawn from live data. The truck drives in only while pieces
 * are on the way and the van drives out only while transfers wait to be sent.
 */
export function GodownScene({ homeName, sources, available, incoming, outgoing, destinations, next, links }: Props) {
  const shown = [...destinations].sort((a, b) => Number(b.sending > 0) - Number(a.sending > 0)).slice(0, MAX_PLACES);
  const hidden = destinations.length - shown.length;
  const pointAt = next && next.lane !== "arriving" ? next.task.to.id : null;
  const pointerKey = next ? next.lane + next.task.id : "";
  const pointsOut = pointAt !== null && !shown.some((place) => place.id === pointAt);
  const code = shortCode(homeName);
  const source = sources.length ? sources.join(", ") : "Incoming stock";

  return (
    <section aria-label={`Stock flow at ${homeName}`} className="gd-scene">
      <span className="gd-cloud" style={{ left: "27%", top: "16%" }} aria-hidden="true" />
      <span className="gd-cloud" style={{ left: "68%", top: "10%" }} aria-hidden="true" />

      <Link href={links.incoming} className="gd-cell gd-source" aria-label={incoming ? `${incoming} pieces on the way from ${source}` : "Incoming transfers"}>
        <span className={`gd-bubble ${incoming ? "" : "gd-bubble-quiet"}`}>
          {incoming ? <><b className="code"><Count value={incoming} /></b> pieces on the way</> : "Nothing on the way"}
        </span>
        <SourceGodown code={sources.length === 1 ? shortCode(sources[0]) : "IN"} />
        <span className="gd-name">{source}</span>
      </Link>

      <div className="gd-road gd-road-in">
        {incoming > 0 && <Truck />}
        {next?.lane === "arriving" && <Pointer key={pointerKey} next={next} />}
      </div>

      <Link href={links.inventory} className="gd-cell gd-home" aria-label={`${available ?? 0} pieces available at ${homeName}`}>
        {available !== null && <span className="gd-bubble gd-bubble-dark"><b className="code"><Count value={available} /></b> available in {code}</span>}
        <HomeGodown code={code} boxes={Math.min(16, Math.ceil((available ?? 0) / 15))} />
        <span className="gd-name">{homeName}</span>
      </Link>

      <div className="gd-road gd-road-out">
        {outgoing > 0 && <Truck out />}
        {pointsOut && next && <Pointer key={pointerKey} next={next} />}
      </div>

      <div className="gd-cell gd-dests">
        <ul className="gd-places" aria-label="Where stock goes">
          {shown.map((place) => (
            <li key={place.id} className="gd-place">
              <Link href={links.tasks} aria-label={place.sending ? `${place.name}: ${place.sending} to send` : place.name}>
                {place.id === pointAt && next && <Pointer key={pointerKey} next={next} />}
                {place.type === "online" ? <Website /> : <Shop />}
                {place.sending > 0 && <span className="gd-badge">{place.sending}</span>}
                <span className="gd-name">{place.name}</span>
              </Link>
            </li>
          ))}
        </ul>
        {hidden > 0 && <span className="gd-more">+{hidden} more</span>}
      </div>
    </section>
  );
}
