"use client";

import Link from "next/link";
import { BookOpen, Hand, MessageCircle, Moon, Sun } from "lucide-react";
import type { ReactNode } from "react";

function toggleTheme() {
  const root = document.documentElement;
  const next = root.dataset.appearance === "dark" ? "light" : "dark";
  root.dataset.appearance = next;
  try {
    localStorage.setItem("airsign.appearance", next);
  } catch {
    // The current document still supports switching when storage is blocked.
  }
}

const pages = [
  { title: "Conversation", href: "/", icon: MessageCircle },
  { title: "Practice", href: "/app?mode=alphabet", icon: BookOpen },
  { title: "Custom signs", href: "/app?mode=custom", icon: Hand },
] as const;

export function SiteHeader({ current, children }: {
  current?: typeof pages[number]["title"];
  children?: ReactNode;
}) {
  return (
    <header className="site-head">
      <div className="site-bar">
        <Link href="/" className="site-logo"><Hand aria-hidden="true" />AirSign</Link>
        <nav aria-label="Main">
          {pages.map(({ title, href, icon: Icon }) => (
            <Link key={title} href={href} aria-current={title === current ? "page" : undefined}>
              <Icon aria-hidden="true" />{title}
            </Link>
          ))}
        </nav>
        <div className="site-actions">
          {children}
          <button className="theme-switch" onClick={toggleTheme} type="button">
            <span className="show-light" title="Switch to dark mode"><Moon /><span className="sr-only">Switch to dark mode</span></span>
            <span className="show-dark" title="Switch to light mode"><Sun /><span className="sr-only">Switch to light mode</span></span>
          </button>
        </div>
      </div>
    </header>
  );
}
