export function BrandLogo() {
  return (
    <span className="brand-logo" role="img" aria-label="Momentos Clip">
      <img className="brand-mark" src="/momentos-cobalt-mark.png" alt="" width={36} height={36} />
      <span className="brand-word" aria-hidden="true" />
      <span className="brand-clip" aria-hidden="true" />
    </span>
  );
}
