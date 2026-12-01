import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { BrowserRouter, Navigate, Route, Routes } from "react-router-dom";
import { AdminPage } from "./pages/admin";
import { DashboardPage } from "./pages/dashboard";
import { JoinPage } from "./pages/join";
import { JudgePage } from "./pages/judge";
import { LoginPage } from "./pages/login";
import "./styles.css";

createRoot(document.getElementById("root")!).render(
	<StrictMode>
		<BrowserRouter>
			<Routes>
				<Route path="/login" element={<LoginPage />} />
				<Route path="/join" element={<JoinPage />} />
				<Route path="/dashboard/*" element={<DashboardPage />} />
				<Route path="/judge/*" element={<JudgePage />} />
				<Route path="/super-admin/*" element={<AdminPage />} />
				<Route path="*" element={<Navigate to="/dashboard" replace />} />
			</Routes>
		</BrowserRouter>
	</StrictMode>,
);
