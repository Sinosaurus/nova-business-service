import type MarkdownIt from 'markdown-it';
import { defineConfig } from 'vitepress';

/** HTML 属性值转义 */
function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/"/g, '&quot;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

const config = defineConfig({
  title: 'Microservices 微服务模板',
  description: 'NestJS 企业级微服务模板 — 架构 · 配置 · 开发指南',
  lang: 'zh-CN',
  cleanUrls: true,
  lastUpdated: true,
  // 忽略本地开发服务器链接与静态资产链接的死链检查
  ignoreDeadLinks: [/^https?:\/\/localhost/, /^\/apollo-application\.properties$/],

  markdown: {
    config(md: MarkdownIt) {
      // 将 ```mermaid 代码块渲染为 <Mermaid> 组件
      const defaultFence = md.renderer.rules.fence;
      md.renderer.rules.fence = (tokens, idx, options, env, self) => {
        const token = tokens[idx];
        const info = token.info.trim();
        const lang = info.split(/\s+/u)[0];
        if (lang === 'mermaid') {
          return `<Mermaid code="${escapeHtml(token.content)}" />`;
        }
        return defaultFence ? defaultFence(tokens, idx, options, env, self) : '';
      };
    },
  },

  themeConfig: {
    logo: 'https://docs.nestjs.com/assets/logo-small.svg',
    nav: [
      { text: '首页', link: '/' },
      { text: '架构', link: '/architecture' },
      { text: '生产就绪治理', link: '/enterprise-readiness-review' },
      { text: '模块详解', link: '/guide/modules-overview' },
      { text: '接入配置', link: '/guide/onboarding' },
      { text: '统一身份', link: '/guide/identity-resolution' },
      { text: '配置', link: '/configuration' },
      { text: '微服务通信', link: '/service-communication-demo' },
      { text: 'Java 平台对齐', link: '/java-platform-alignment' },
    ],
    sidebar: [
      {
        text: '指南',
        items: [
          { text: '简介', link: '/' },
          { text: '架构说明', link: '/architecture' },
          { text: '企业级生产就绪治理', link: '/enterprise-readiness-review' },
          { text: '生产落地待办', link: '/todo' },
          { text: '配置管理', link: '/configuration' },
          { text: '接入配置流程', link: '/guide/onboarding' },
          { text: '统一身份解析', link: '/guide/identity-resolution' },
        ],
      },
      {
        text: '模块详解',
        items: [
          { text: '模块总览', link: '/guide/modules-overview' },
          { text: '通用层（common）', link: '/guide/common-module' },
          { text: '配置层（config）', link: '/guide/config-module' },
          { text: '基础设施（infra）', link: '/guide/infra-modules' },
          { text: '健康检查（health）', link: '/guide/health-module' },
          { text: '可观测性与日志上下文', link: '/guide/observability' },
          { text: '业务模块（modules）', link: '/guide/business-modules' },
          { text: '业务开发与分层示例', link: '/guide/business-development' },
        ],
      },
      {
        text: '进阶',
        items: [
          { text: '微服务通信示例', link: '/service-communication-demo' },
          { text: '离线安装', link: '/offline-install' },
          { text: 'Java 平台对齐', link: '/java-platform-alignment' },
        ],
      },
    ],
    footer: {
      message: 'MIT License · NestJS 企业级微服务模板',
      copyright: 'Copyright © 2026 Nova CBB',
    },
    outline: { level: [2, 3], label: '本页目录' },
    docFooter: { prev: '上一页', next: '下一页' },
    darkModeSwitchLabel: '外观',
    returnToTopLabel: '返回顶部',
    lastUpdatedText: '最后更新',
    notFound: {
      title: '页面不存在',
      quote: '你访问的页面不存在或已被移动。',
      linkLabel: '返回首页',
    },
  },
});

export default config;
