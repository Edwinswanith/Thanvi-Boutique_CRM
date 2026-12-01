import Link from "next/link";
import { isLate, problemsAt, type HeadHomeData, type HeadLocation, type HeadTransferAlert } from "@/lib/headHome";
import { formatINR } from "@/lib/money";
import { PlaceIcon } from "./PlaceIcon";

function Tile({ location, home, now }: { location: HeadLocation; home: HeadHomeData; now: number }) {
  const focused = home.focus?.id === location.id;
  const problems = problemsAt(home, location.id, now);
  const late = home.onTheRoad.some((alert) => alert.to.id === location.id && isLate(alert.since, now));
  return (
    <Link
      href={focused ? "/admin" : "/admin?location=" + location.id}
      aria-current={focused ? "true" : undefined}
      aria-label={`${location.name}: ${location.available} pieces available${problems ? `, ${problems} ${problems === 1 ? "problem" : "problems"}` : ""}`}
      className={`hd-tile ${location.type === "godown" ? "hd-tile-godown" : ""} ${focused ? "hd-tile-on" : home.focus ? "hd-tile-dim" : ""}`}
      data-testid={"hd-tile-" + location.code}
      data-available={location.available}
      data-incoming={location.arriving}
    >
      {problems > 0 && <span className="hd-badge">{problems}</span>}
      <span className="flex items-center gap-1.5 whitespace-nowrap text-sm font-bold"><PlaceIcon type={location.type} />{location.name}</span>
      <span className="code block text-2xl font-semibold leading-tight" data-testid={"available-" + location.code}>{location.available}</span>
      <span className="block text-xs text-ink-soft">pieces available</span>
      {location.arriving > 0 && (
        <span className={`block text-xs ${late ? "font-semibold text-madder" : "text-ink-soft"}`}>
          <b className="code" data-testid={"incoming-" + location.code}>{location.arriving}</b> arriving{late ? " · late" : ""}
        </span>
      )}
      {location.salesToday !== null && <span className="block text-xs text-ink-soft">today {formatINR(location.salesToday)}</span>}
    </Link>
  );
}

function Wire({ alerts, now }: { alerts: HeadTransferAlert[]; now: number }) {
  const pieces = alerts.reduce((total, alert) => total + alert.pieces, 0);
  const late = alerts.some((alert) => isLate(alert.since, now));
  return (
    <div className={`hd-wire ${alerts.length ? "hd-wire-on" : ""} ${late ? "hd-wire-late" : ""}`} aria-hidden="true">
      {pieces > 0 && <span>{pieces} pcs</span>}
    </div>
  );
}

/** Godowns in a row, then every shop and website; the connecting lines move only while stock is on the road. */
export function HeadNetwork({ home }: { home: HeadHomeData }) {
  const now = Date.parse(home.generatedAt);
  const godowns = home.locations.filter((location) => location.type === "godown");
  const others = home.locations.filter((location) => location.type !== "godown");
  const isGodown = new Set(godowns.map((location) => location.id));
  const between = (a: string, b: string) => home.onTheRoad.filter((alert) =>
    (alert.from.id === a && alert.to.id === b) || (alert.from.id === b && alert.to.id === a));
  const outbound = home.onTheRoad.filter((alert) => isGodown.has(alert.from.id) && !isGodown.has(alert.to.id));

  return (
    <div className="hd-net">
      {godowns.map((location, index) => (
        <div key={location.id} className="hd-net-step">
          {index > 0 && <Wire alerts={between(godowns[index - 1].id, location.id)} now={now} />}
          <Tile location={location} home={home} now={now} />
        </div>
      ))}
      {others.length > 0 && (
        <div className="hd-net-step hd-net-dests">
          {godowns.length > 0 && <Wire alerts={outbound} now={now} />}
          <div className="hd-dests">{others.map((location) => <Tile key={location.id} location={location} home={home} now={now} />)}</div>
        </div>
      )}
    </div>
  );
}
