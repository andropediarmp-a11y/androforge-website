import Link from "next/link";
import type { ReactNode } from "react";

export function PortalNavigation({ items, current, label, children }: {
  items: readonly (readonly [href: string, label: string])[];
  current: string;
  label: string;
  children?: ReactNode;
}) {
  return <nav className="panel portal-nav stack" aria-label={label}>
    {items.map(([href, name]) => <Link key={href} href={href} aria-current={href === current ? "page" : undefined}>{name}</Link>)}
    {children}
  </nav>;
}
