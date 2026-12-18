import { ROLE_LABELS } from "@sitequote/shared";
import { Suspense } from "react";
import { NavLinks, NavList } from "@/components/NavLinks";
import { NotificationBell } from "@/components/NotificationBell";
import headerStyles from "@/components/StaffHeader.module.css";
import { SubmitButton } from "@/components/SubmitButton";
import { getMe } from "@/lib/me";
import { apiPublicUrl } from "@/lib/server-env";
import { signOut } from "../login/actions";
import { unreadCount } from "./notifications/actions";
import styles from "./staff.module.css";

export default function StaffLayout({ children }: LayoutProps<"/">) {
  return (
    <>
      <header className={headerStyles.bar}>
        <div className={headerStyles.inner}>
          <Suspense fallback={<span className={headerStyles.company}>sitequote</span>}>
            <Company />
          </Suspense>
          <Suspense fallback={<NavList pathname={null} />}>
            <Nav />
          </Suspense>
          <Suspense fallback={null}>
            <Bell />
          </Suspense>
          <Suspense fallback={null}>
            <User />
          </Suspense>
        </div>
      </header>
      <main className={styles.main}>{children}</main>
    </>
  );
}

async function Company() {
  const me = await getMe();
  return <span className={headerStyles.company}>{me.company.name}</span>;
}

async function Nav() {
  const me = await getMe();
  return <NavLinks isOwner={me.role === "owner"} />;
}

async function User() {
  const me = await getMe();
  return (
    <div className={headerStyles.user}>
      <span>
        {me.name} <span className="muted">{ROLE_LABELS[me.role]}</span>
      </span>
      <form action={signOut}>
        <SubmitButton className={`button-quiet ${headerStyles.signOut}`}>로그아웃</SubmitButton>
      </form>
    </div>
  );
}

async function Bell() {
  return (
    <NotificationBell
      initialUnread={await unreadCount()}
      socketUrl={apiPublicUrl()}
    />
  );
}
