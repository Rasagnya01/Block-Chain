import type { Metadata } from "next";
import BuyerWorkspace from "../buyer-scan/workspace";

export const metadata: Metadata = { title: "Buyer Scan" };

export default function BuyerPage() {
  return <BuyerWorkspace />;
}
