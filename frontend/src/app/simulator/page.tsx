import type { Metadata } from "next";
import AttackWorkspace from "../attack-simulator/workspace";

export const metadata: Metadata = { title: "Attack Simulator" };

export default function SimulatorPage() {
  return <AttackWorkspace />;
}
