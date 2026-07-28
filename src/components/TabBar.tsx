"use client";
import Link from "next/link";
import { usePathname } from "next/navigation";

const tabs = [
  { href: "standings", label: "Class.", icon: "📊" },
  { href: "results", label: "Risultati", icon: "📈" },
  { href: "bucket", label: "Bucket", icon: "🎯" },
  { href: "groups", label: "Gironi", icon: "📋" },
  { href: "knockout", label: "KO", icon: "🏆" },
  { href: "rules", label: "Regole", icon: "📖" },
  { href: "admin", label: "Admin", icon: "⚙️", adminOnly: true },
];

export function TabBar({ roomId, isAdmin }: { roomId: string; isAdmin: boolean }) {
  const pathname = usePathname();
  const visible = tabs.filter((t) => !t.adminOnly || isAdmin);
  return (
    <nav className="fixed bottom-0 inset-x-0 z-20">
      <div className="max-w-2xl mx-auto px-3 pb-3">
        <div className="card grid backdrop-blur"
          style={{ gridTemplateColumns: `repeat(${visible.length}, 1fr)` }}>
          {visible.map((t) => {
            const href = `/room/${roomId}/${t.href}`;
            const active = pathname?.endsWith(`/${t.href}`);
            return (
              <Link key={t.href} href={href} className={`tab-link ${active ? "active" : ""}`}>
                <span className="tab-icon">{t.icon}</span>
                <span>{t.label}</span>
              </Link>
            );
          })}
        </div>
      </div>
    </nav>
  );
}
