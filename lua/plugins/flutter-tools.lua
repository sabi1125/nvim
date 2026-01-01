return {
    {
        "nvim-flutter/flutter-tools.nvim",
        dependencies = {
            "nvim-lua/plenary.nvim"
        },
        config = function ()
            require("flutter-tools").setup {
                widget_guides = { enabled = true },
                settings = {
                    showTodos = true,
                    completeFunctionCalls = true,
                    renameFilesWithClasses = "prompt", -- "always"
                    enableSnippets = true,
                    updateImportsOnRename = true, -- Whether to update imports and other directives when files are renamed. Required for `FlutterRename` command.
                }
            }
        end,
        ft = "dart",
    },
}
