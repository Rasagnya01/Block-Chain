import type { Metadata } from "next";
import WarehouseWorkspace from "./workspace";

export const metadata: Metadata = { title: "Warehouse" };

export default function WarehousePage() {
  return <WarehouseWorkspace />;
}
