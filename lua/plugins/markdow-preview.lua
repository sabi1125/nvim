return {
  {
    "iamcco/markdown-preview.nvim",
    ft = { "markdown" },  -- only load for markdown files
    build = "cd app && npm install",  -- build step (Node.js required)
    config = function()
      vim.g.mkdp_auto_start = 0        -- don't auto-open preview
      vim.g.mkdp_auto_close = 0        -- auto-close when leaving buffer
      vim.g.mkdp_refresh_slow = 0
      vim.g.mkdp_command_for_global = 0
      vim.g.mkdp_open_to_the_world = 0
      vim.g.mkdp_browser = ""          -- leave empty to use default browser
      vim.g.mkdp_theme = "light"

      -- enable mermaid support (via markdown-it plugin)
      vim.g.mkdp_preview_options = {
        markdown = {
          mermaid = { theme = "dark" }
        }
      }
      vim.g.mkdp_markdown_css = vim.fn.expand("~/.config/nvim/css/markdown-preview.css")
    end,
  },
}
