const { defineConfig } = require('@playwright/test')

module.exports = defineConfig({
    testDir: './tests',
    workers: 1,
    use: {
        baseURL: 'http://127.0.0.1:4173',
        viewport: { width: 980, height: 620 },
        launchOptions: { args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'] },
    },
    webServer: {
        command: 'node tests/serve.cjs',
        url: 'http://127.0.0.1:4173',
    },
})
