import dynamic from "next/dynamic";

const LocalSendView = dynamic(
  () =>
    import("@/components/localsend/localsend-view").then((module) => ({
      default: module.LocalSendView,
    })),
  { ssr: false },
);

export const metadata = {
  title: "Envío local · Atlantium",
};

export default function LocalSendPage() {
  return <LocalSendView />;
}
