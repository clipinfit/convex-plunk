import { RootProvider } from "fumadocs-ui/provider/next";
import type { Metadata } from "next";
import "./global.css";
export const metadata: Metadata = {
  title: {
    default: "convex-plunk · Email delivery for Convex",
    template: "%s · convex-plunk",
  },
  description:
    "Schedule transactional emails, manage contacts and subscriptions, and trigger Plunk workflows from Convex.",
};
export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html lang="en" suppressHydrationWarning>
      <body>
        <RootProvider>{children}</RootProvider>
      </body>
    </html>
  );
}
