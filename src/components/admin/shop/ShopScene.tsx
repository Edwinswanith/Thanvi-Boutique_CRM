import Link from "next/link";
import { Count } from "@/components/admin/godown/Count";
import { formatINR } from "@/lib/money";
import type { ShopHomeData, ShopStart } from "@/lib/shopHome";

function shortCode(name: string) {
  const number = name.match(/\d+$/);
  return number ? "G" + number[0] : name.slice(0, 3).toUpperCase();
}

function Godown({ code }: { code: string }) {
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

function Storefront({ label }: { label: string }) {
  const stripes = [34, 66, 98, 130, 162, 194, 226, 258];
  return (
    <svg viewBox="0 0 320 196" className="gd-art" aria-hidden="true">
      <rect x="14" y="58" width="292" height="136" fill="#fff" stroke="#dccbbd" strokeWidth="1.5" />
      <path d="M0 28h320l-10 34H10z" fill="#7b1e3a" />
      {stripes.map((x) => <path key={x} d={`M${x} 28v34`} stroke="#fff" strokeWidth="3" opacity=".7" />)}
      <rect x="84" y="4" width="152" height="24" rx="4" fill="#25242b" />
      <text x="160" y="21" textAnchor="middle" fontSize="14" fontWeight="700" fill="#d5b359">{label}</text>
      {/* window with sarees on display */}
      <rect x="38" y="82" width="104" height="70" fill="#f8eed3" stroke="#a07a1f" strokeWidth="1.5" />
      <rect className="gd-lit" x="38" y="82" width="104" height="70" fill="#d5b359" opacity=".16" />
      <path d="M54 82v58l10-26 10 26V82M82 82v58l10-30 10 30V82M110 82v58l10-22 10 22V82" fill="none" stroke="#7b1e3a" strokeWidth="5" strokeLinejoin="round" opacity=".85" />
      <rect x="164" y="102" width="50" height="92" fill="#f6e4ea" stroke="#7b1e3a" strokeWidth="1.5" />
      {/* billing counter */}
      <rect x="232" y="112" width="66" height="44" fill="#fff" stroke="#25242b" strokeWidth="1.5" />
      <rect x="242" y="120" width="46" height="18" fill="#25242b" />
      <path d="M246 130h38" stroke="#d5b359" strokeWidth="3" />
      <rect x="224" y="156" width="82" height="38" fill="#3a3841" />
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

interface Props {
  home: ShopHomeData;
  start: ShopStart;
  links: { incoming: string; inventory: string; invoices?: string };
}

/** The godown → the road (a truck only while stock is on the way) → this shop and its counter. */
export function ShopScene({ home, start, links }: Props) {
  const name = home.location?.name ?? "Your shop";
  const source = home.source;
  return (
    <section aria-label={`Stock coming to ${name}`} className="gd-scene gd-scene-shop">
      <span className="gd-cloud" style={{ left: "28%", top: "14%" }} aria-hidden="true" />
      <span className="gd-cloud" style={{ left: "88%", top: "8%" }} aria-hidden="true" />

      <Link href={links.incoming} className="gd-cell gd-source" aria-label={home.arriving ? `${home.arriving} pieces on the way` : "Incoming transfers"}>
        <span className={`gd-bubble ${home.arriving ? "" : "gd-bubble-quiet"}`}>
          {home.arriving ? <><b className="code"><Count value={home.arriving} /></b> pieces on the way</> : "Nothing on the way"}
        </span>
        <Godown code={source ? shortCode(source.name) : "G"} />
        <span className="gd-name">{source?.name ?? "Godown"}</span>
      </Link>

      <div className="gd-road">{home.arriving > 0 && <Truck />}</div>

      <div className="gd-cell gd-home">
        {start === "receive" && (
          <span className="gd-pointer" aria-hidden="true">
            <span className="gd-pointer-text">Receive here</span>
            <svg viewBox="0 0 26 30" width="22" height="26"><path d="M13 30 2 16h7V0h8v16h7z" fill="#d5b359" stroke="#a07a1f" strokeWidth="1.5" strokeLinejoin="round" /></svg>
          </span>
        )}
        {home.available !== null && (
          <Link href={links.inventory} className="gd-bubble gd-bubble-dark" aria-label={`${home.available} pieces available at ${name}`}>
            <b className="code"><Count value={home.available} /></b> pieces in shop
          </Link>
        )}
        {home.counter && links.invoices && (
          <Link href={links.invoices} className="gd-bubble gd-shop-sale" aria-label={`${formatINR(home.counter.today)} sold today`}>
            <b className="code">{formatINR(home.counter.today).replace(/\.00$/, "")}</b> today
          </Link>
        )}
        <Storefront label={name.toUpperCase()} />
      </div>
    </section>
  );
}
