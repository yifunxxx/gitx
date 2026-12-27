import { createApp } from "vue";
import { createPinia } from "pinia";
import App from "./App.vue";
import { useCommitStore } from "./stores/commitStore";
import { bootstrapActions } from "./actions";
import { i18n } from "./i18n";
import "./styles/globals.css";

bootstrapActions();

const pinia = createPinia();
const app = createApp(App).use(pinia).use(i18n);

// Start session-wide draft watchers outside component setup so they cannot
// retain the first Commit panel when it is replaced on undock.
useCommitStore(pinia);
app.mount("#app");
