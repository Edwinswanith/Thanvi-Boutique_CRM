import Link from "next/link";
import { Count } from "@/components/admin/godown/Count";
import { isLate, piecesOnTheWay, receiptPieces, type ReceivingHomeData, type ReceivingStart } from "@/lib/receivingHome";

function shortCode(name: string) {
  const number = name.match(/\d+$/);
  return number ? "G" + number[0] : name.slice(0, 3).toUpperCase();
}

function VendorVan() {
  return (
    <svg viewBox="0 0 150 76" className="gd-art" aria-hidden="true">
      <rect x="2" y="8" width="96" height="48" rx="4" fill="#fff" stroke="#7b1e3a" strokeWidth="2.5" />
      <path d="M98 20h26l16 18v18H98z" fill="#7b1e3a" />
      <rect x="106" y="26" width="14" height="11" fill="#f6e4ea" />
      <path d="M12 22h76M12 32h76M12 42h76" stroke="#f6e4ea" strokeWidth="4" />
      <circle cx="26" cy="62" r="9" fill="#25242b" /><circle cx="118" cy="62" r="9" fill="#25242b" />
    </svg>
  );
}

function ReceivingGodown({ boxes, code }: { boxes: number; code: string }) {
  return (
    <svg viewBox="0 0 250 160" className="gd-art" aria-hidden="true">
      <rect x="36" y="62" width="198" height="96" fill="#fffaf0" stroke="#a07a1f" strokeWidth="2" />
      <path d="M22 66 135 2l113 64z" fill="#f8eed3" stroke="#a07a1f" strokeWidth="3" strokeLinejoin="round" />
      <rect x="109" y="28" width="52" height="22" rx="4" fill="#25242b" />
      <text x="135" y="44" textAnchor="middle" fontSize="14" fontWeight="700" fill="#d5b359">{code}</text>
      <rect x="72" y="82" width="126" height="76" fill="#3a3841" />
      <rect className="gd-lit" x="72" y="82" width="126" height="76" fill="#d5b359" opacity=".16" />
      <path d="M76 110h118M76 140h118" stroke="#a07a1f" strokeWidth="3" />
      {Array.from({ length: boxes }, (_, i) => (
        <g key={i} transform={`translate(${80 + (i % 8) * 14} ${i < 8 ? 98 : 128})`}>
          <rect width="14" height="11" fill="#d5b359" stroke="#a07a1f" /><path d="M0 4h14" stroke="#a07a1f" />
        </g>
      ))}
      {/* receiving desk with the label printer */}
      <rect x="2" y="120" width="40" height="38" fill="#fff" stroke="#dccbbd" strokeWidth="1.5" />
      <rect x="8" y="110" width="28" height="14" rx="2" fill="#25242b" />
      <rect x="13" y="100" width="18" height="12" fill="#fff" stroke="#25242b" />
      <path d="M16 104h12M16 108h8" stroke="#25242b" strokeWidth="1.2" />
    </svg>
  );
}

function NextGodown({ code }: { code: string }) {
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

function Truck() {
  return (
    <svg viewBox="0 0 104 44" className="gd-vehicle" aria-hidden="true">
      <rect x="1" y="1" width="72" height="30" rx="3" fill="#fff" stroke="#25242b" strokeWidth="2" />
      {[8, 26, 44].map((x) => <rect key={x} x={x} y="11" width="14" height="11" fill="#d5b359" stroke="#a07a1f" />)}
      <path d="M73 8h16l10 12v11H73z" fill="#d5b359" stroke="#25242b" strokeWidth="2" strokeLinejoin="round" />
      <circle className="gd-wheel" cx="18" cy="35" r="7" fill="#25242b" stroke="#fff" strokeWidth="2" strokeDasharray="4 3" />
      <circle className="gd-wheel" cx="84" cy="35" r="7" fill="#25242b" stroke="#fff" strokeWidth="2" strokeDasharray="4 3" />
    </svg>
  );
}

const POINTER: Record<ReceivingStart, string> = { incoming: "Receive this", send: "Send this first", shelve: "Shelve these", receive: "Receive here" };

function Pointer({ start }: { start: ReceivingStart }) {
  return (
    <span className="gd-pointer" aria-hidden="true">
      <span className="gd-pointer-text">{POINTER[start]}</span>
      <svg viewBox="0 0 26 30" width="22" height="26"><path d="M13 30 2 16h7V0h8v16h7z" fill="#d5b359" stroke="#a07a1f" strokeWidth="1.5" strokeLinejoin="round" /></svg>
    </span>
  );
}

interface Props {
  home: ReceivingHomeData;
  start: ReceivingStart;
  links: { receive: string; inventory: string; sent: string };
}

/** Vendors → this receiving godown → the next godown. The truck moves only while stock is on the road. */
export function ReceivingScene({ home, start, links }: Props) {
  const now = Date.parse(home.generatedAt);
  const name = home.location?.name ?? "Your godown";
  const received = receiptPieces(home);
  const onRoad = piecesOnTheWay(home);
  const late = (home.onTheWay?.rows ?? []).some((row) => isLate(row.since, now));
  const next = home.nextStop;

  return (
    <section aria-label={`Stock flow at ${name}`} className="gd-scene gd-scene-receiving">
      <span className="gd-cloud" style={{ left: "30%", top: "14%" }} aria-hidden="true" />
      <span className="gd-cloud" style={{ left: "72%", top: "9%" }} aria-hidden="true" />

      <Link href={links.receive} className="gd-cell gd-source" aria-label={received ? `Vendors: ${received} pieces received today` : "Vendors: no receipts yet today"}>
        <span className={`gd-bubble ${received ? "" : "gd-bubble-quiet"}`}>
          {received ? <><b className="code"><Count value={received} /></b> received today</> : "No receipts yet today"}
        </span>
        <VendorVan />
        <span className="gd-name">Vendors</span>
      </Link>

      <div className="gd-road gd-road-in">{start === "receive" && <Pointer start={start} />}</div>

      <Link href={links.inventory} className="gd-cell gd-home" aria-label={`${home.available ?? 0} pieces available at ${name}`}>
        {start === "shelve" && <Pointer start={start} />}
        {home.available !== null && <span className="gd-bubble gd-bubble-dark"><b className="code"><Count value={home.available} /></b> pieces in {shortCode(name)}</span>}
        <ReceivingGodown code={shortCode(name)} boxes={Math.min(16, Math.ceil((home.available ?? 0) / 4))} />
        <span className="gd-name">{name}</span>
      </Link>

      <div className="gd-road gd-road-out">
        {onRoad > 0 && <Truck />}
        {(start === "send" || start === "incoming") && <Pointer start={start} />}
      </div>

      <Link href={links.sent} className="gd-cell gd-source gd-next" aria-label={onRoad ? `${onRoad} pieces on the way` : "Sent transfers"}>
        <span className={`gd-bubble ${onRoad ? (late ? "gd-bubble-late" : "") : "gd-bubble-quiet"}`}>
          {onRoad ? <><b className="code"><Count value={onRoad} /></b> on the way{late ? " · late" : ""}</> : "Nothing on the way"}
        </span>
        <NextGodown code={next ? shortCode(next.name) : "→"} />
        <span className="gd-name">{next?.name ?? "Next location"}</span>
      </Link>
    </section>
  );
}
