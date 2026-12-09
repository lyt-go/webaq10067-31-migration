import { createApp } from 'vue'

import App from './App.vue'
import router from './router'
import { installFacade } from './api/scenario-service'
import './styles/global.css'

// 暴露稳定的脚本化复核门面，便于跨窗口/自动化核验迁移与复查状态。
installFacade()

const app = createApp(App)
app.use(router)
app.mount('#app')
