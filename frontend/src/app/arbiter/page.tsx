import type { Metadata } from "next";
import ArbiterWorkspace from "./workspace";

export const metadata: Metadata = { title: "Arbiter" };

export default function ArbiterPage() {
  return <ArbiterWorkspace />;
}
