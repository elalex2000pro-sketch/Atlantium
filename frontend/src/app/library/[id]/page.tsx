import { BookReaderPageClient } from "./client";

export function generateStaticParams() {
  return [{ id: "__shell__" }];
}

export default function BookReaderPage() {
  return <BookReaderPageClient />;
}
