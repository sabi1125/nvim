return {
  "nvim-treesitter/nvim-treesitter",
  build = ":TSUpdate",
  config = function()
    local status, configs = pcall(require, "nvim-treesitter.configs")
    if not status then
      print("Treesitter not found yet - try running :Lazy sync")
      return
    end

    configs.setup({
      indent = {
        enable = true,
        disable = { "dart" },
      },
    })
  end,
}
