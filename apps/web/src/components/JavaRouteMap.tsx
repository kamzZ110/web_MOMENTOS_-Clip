import coastline from '@assets/java-island.svg';

export function JavaRouteMap() {
  return (
    <svg className="java-route-map" viewBox="0 -45 1000 380" role="img" aria-label="Pulau Jawa. Contoh sesi Duo antara Host di Jakarta dan Guest di Bandung.">
      <image href={coastline} width="1000" height="320" />
      <path className="java-route" d="M185 50 Q251 43 261 121" />
      <g className="java-host" transform="translate(185 50)">
        <path className="java-leader" d="M0 0 L-20 -31 H-47" />
        <circle className="java-pulse" r="9" /><circle className="java-pin" r="5" />
        <text textAnchor="end" x="-49" y="-32">Jakarta</text><text className="java-role" textAnchor="end" x="-49" y="-14">HOST</text>
      </g>
      <g className="java-guest" transform="translate(261 121)">
        <path className="java-leader" d="M0 0 L-20 48 H-45" />
        <circle className="java-pulse" r="9" /><circle className="java-pin" r="5" />
        <text textAnchor="end" x="-47" y="51">Bandung</text><text className="java-role" textAnchor="end" x="-47" y="69">GUEST</text>
      </g>
    </svg>
  );
}
