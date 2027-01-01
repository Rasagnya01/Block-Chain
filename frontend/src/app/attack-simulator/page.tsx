import type { Metadata } from "next";
import AttackWorkspace from "./workspace";

export const metadata: Metadata = { title: "Attack Simulator" };

export default function AttackSimulatorPage() {
  return <AttackWorkspace />;
}
