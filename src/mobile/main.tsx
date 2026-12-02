import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { MobileApp } from "./MobileApp";
import "./mobile.css";

createRoot(document.getElementById("mobile-root")!).render(
  <StrictMode>
    <MobileApp />
  </StrictMode>,
);
