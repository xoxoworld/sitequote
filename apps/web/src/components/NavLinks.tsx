"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import styles from "./StaffHeader.module.css";

const LINKS = [
  { href: "/requests", label: "견적 요청" },
  { href: "/quotes", label: "견적서" },
] as const;

export function NavLinks() {
  return <NavList pathname={usePathname()} />;
}

/** The links without knowing the current page: what shows until the pathname is known. */
export function NavList({ pathname }: { pathname: string | null }) {
  return (
    <nav className={styles.nav} aria-label="주요 메뉴">
      {LINKS.map((link) => (
        <Link
          key={link.href}
          href={link.href}
          className={styles.link}
          aria-current={pathname?.startsWith(link.href) ? "page" : undefined}
        >
          {link.label}
        </Link>
      ))}
    </nav>
  );
}
