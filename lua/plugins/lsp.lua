return {
	{
		"neovim/nvim-lspconfig",
		event = "BufReadPre",
		dependencies = {
			"williamboman/mason-lspconfig.nvim",
			"folke/lazydev.nvim",
			{
				"Fildo7525/pretty_hover",
				event = "LspAttach",
				opts = {
					border = "rounded",
					max_width = 80,
					max_height = 20,
					toggle = false,
					wrap = true,
				},
				config = function(_, opts)
					require("pretty_hover").setup(opts)
				end,
			},
		},

		config = function()
			local capabilities = require("blink.cmp").get_lsp_capabilities()

			--------------------------------------------------------------------
			-- Global diagnostic + hover borders
			--------------------------------------------------------------------
			vim.diagnostic.config({
				float = { border = "rounded" },
			})

			vim.lsp.handlers["textDocument/hover"] = vim.lsp.with(vim.lsp.handlers.hover, { border = "rounded" })

			vim.lsp.handlers["textDocument/signatureHelp"] =
				vim.lsp.with(vim.lsp.handlers.signature_help, { border = "rounded" })

			--------------------------------------------------------------------
			-- LSP Attach Keymaps
			--------------------------------------------------------------------
			vim.api.nvim_create_autocmd("LspAttach", {
				callback = function(args)
					local bufnr = args.buf
					local opts = { buffer = bufnr, noremap = true, silent = true }

					-- Hover (prefer pretty_hover)
					local has_pretty_hover, pretty_hover = pcall(require, "pretty_hover")
					if has_pretty_hover then
						vim.keymap.set("n", "K", function()
							pretty_hover.hover()
						end, opts)
					else
						vim.keymap.set("n", "K", vim.lsp.buf.hover, opts)
					end

					-- J => diagnostics float (with borders)
					vim.keymap.set("n", "J", function()
						vim.diagnostic.open_float(nil, { focus = false })
					end, opts)

					-- LSP basics
					vim.keymap.set("n", "gd", vim.lsp.buf.definition, opts)
					vim.keymap.set("n", "<leader>rn", vim.lsp.buf.rename, opts)
				end,
			})

			--------------------------------------------------------------------
			-- LSP Servers
			--------------------------------------------------------------------
			local lsp_servers = {
				lua_ls = { capabilities = capabilities },
				gopls = {
					capabilities = capabilities,
					settings = { gopls = { gofumpt = true } },
				},
				ts_ls = { capabilities = capabilities },
				dartls = { capabilities = capabilities },
			}

			for server, config in pairs(lsp_servers) do
				vim.lsp.config[server] = vim.tbl_extend("force", config, {
					on_attach = function(client, bufnr)
						if client.server_capabilities.documentFormattingProvider then
							vim.api.nvim_create_autocmd("BufWritePre", {
								buffer = bufnr,
								callback = function()
									vim.lsp.buf.format({ bufnr = bufnr })
								end,
							})
						end
					end,
				})
			end

			--------------------------------------------------------------------
			-- Diagnostic Signs
			--------------------------------------------------------------------
			local signs = { Error = "", Warn = "", Hint = "", Info = "" }
			for type, icon in pairs(signs) do
				local hl = "DiagnosticSign" .. type
				vim.fn.sign_define(hl, { text = icon, texthl = hl, numhl = hl })
			end
		end,
	},
}
