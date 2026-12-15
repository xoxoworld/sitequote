import { Suspense } from "react";
import { LoginForm } from "./LoginForm";
import styles from "./login.module.css";

export default function LoginPage({ searchParams }: PageProps<"/login">) {
  return (
    <main className={styles.page}>
      <section className={styles.card}>
        <h1 className={styles.title}>sitequote</h1>
        <p className={styles.lead}>직원 로그인</p>
        <Suspense fallback={null}>
          <FormWithNext searchParams={searchParams} />
        </Suspense>
      </section>
    </main>
  );
}

async function FormWithNext({ searchParams }: Pick<PageProps<"/login">, "searchParams">) {
  const { next } = await searchParams;
  return <LoginForm next={typeof next === "string" ? next : ""} />;
}
