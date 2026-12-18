// 组装工作台，桌面主窗口在挂载前接入本地服务。
// Created on 2026-12-17
// @author: https://github.com/Linmoqian
import React from "react";
import ReactDOM from "react-dom/client";
import { Provider } from "react-redux";

import { App as AntApp } from "antd";

import { App } from "./App";
import { store } from "./store";
import { installUserService } from "./services/userService";
import { ThemeProvider } from "./theme/ThemeProvider";
import "./styles/global.css";

const detach = installUserService();
if (detach && import.meta.hot) import.meta.hot.dispose(detach);

ReactDOM.createRoot(document.getElementById("root") as HTMLElement).render(
  <React.StrictMode>
    <Provider store={store}>
      <ThemeProvider>
        {/* Ant Design App 提供 message/modal/notification 上下文 */}
        <AntApp>
          <App />
        </AntApp>
      </ThemeProvider>
    </Provider>
  </React.StrictMode>,
);
