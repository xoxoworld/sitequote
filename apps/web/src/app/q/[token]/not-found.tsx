import styles from "./customer.module.css";

export default function LinkNotFound() {
  return (
    <main className={styles.page}>
      <section className={styles.card}>
        <h1>링크를 찾을 수 없습니다</h1>
        <p className={styles.notice}>
          회수되었거나 주소가 잘못되었을 수 있습니다. 견적을 보낸 업체에 문의해 주세요.
        </p>
      </section>
    </main>
  );
}
