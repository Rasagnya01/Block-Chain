import { getDefaultConfig } from "@rainbow-me/rainbowkit";
import { injectedWallet } from "@rainbow-me/rainbowkit/wallets";
import { http } from "wagmi";
import { baseSepolia } from "wagmi/chains";
import { BASE_SEPOLIA_RPC_URL } from "./contracts.ts";

export const wagmiConfig = getDefaultConfig({
  appName: "ProofBin",
  // Only the injected browser wallet is configured, so no WalletConnect project ID is used.
  projectId: "injected-wallet-only",
  wallets: [{ groupName: "Browser wallet", wallets: [injectedWallet] }],
  chains: [baseSepolia],
  transports: {
    [baseSepolia.id]: http(BASE_SEPOLIA_RPC_URL, { timeout: 15_000, retryCount: 0 }),
  },
  ssr: true,
});
