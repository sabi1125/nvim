return {
	"toppair/peek.nvim",
	event = { "VeryLazy" },
	build = function(plugin)
		-- Standard peek build
		vim.fn.system("cd " .. vim.fn.shellescape(plugin.dir) .. " && deno task --quiet build:fast")

		-- Re-apply our customisations after every update
		local cfg = vim.fn.stdpath("config")
		local pub = plugin.dir .. "/public"

		vim.fn.system(
			"cp " .. vim.fn.shellescape(cfg .. "/peek/custom.css") .. " " .. vim.fn.shellescape(pub .. "/custom.css")
		)
		vim.fn.system(
			"cp " .. vim.fn.shellescape(cfg .. "/peek/custom.js") .. " " .. vim.fn.shellescape(pub .. "/custom.js")
		)

		-- Patch index.html (idempotent)
		local html_path = pub .. "/index.html"
		local lines = vim.fn.readfile(html_path)
		local html = table.concat(lines, "\n")

		if not html:find("custom%.css") then
			html = html:gsub("(</head>)", '  <link href="custom.css" rel="stylesheet" />\n%1')
		end
		if not html:find("custom%.js") then
			html = html:gsub("(</body>)", '  <script src="custom.js"></script>\n%1')
		end

		vim.fn.writefile(vim.split(html, "\n"), html_path)
	end,
	config = function()
		require("peek").setup({
			theme = "light",
			app = "webview",
		})
		vim.api.nvim_create_user_command("MarkdownPreview", require("peek").open, {})
		vim.api.nvim_create_user_command("MarkdownClose", require("peek").close, {})
	end,
}
