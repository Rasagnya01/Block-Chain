import type { Metadata } from "next";
import BuyerWorkspace from "./workspace";

export const metadata: Metadata = { title: "Buyer Scan" };

export default function BuyerScanPage() {
  return <BuyerWorkspace />;
}
