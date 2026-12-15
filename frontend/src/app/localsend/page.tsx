import dynamic from "next/dynamic";

const LocalSendView = dynamic(
  () =>
    import("@/components/localsend/localsend-view").then((module) => ({
      default: module.LocalSendView,
    })),
  { ssr: false },
);

export const metadata = {
  title: "LocalSend · MiiBoo",
};

export default function LocalSendPage() {
  return <LocalSendView />;
}
