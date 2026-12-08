local function csharpier(bufnr)
  local modern_args = { "format", "--stdin-path", "$FILENAME" }
  local manifests = vim.fs.find({ ".config/dotnet-tools.json", "dotnet-tools.json" }, {
    path = vim.fs.dirname(vim.api.nvim_buf_get_name(bufnr)),
    type = "file",
    upward = true,
    limit = math.huge,
  })

  for _, path in ipairs(manifests) do
    local ok, manifest = pcall(function()
      return vim.json.decode(table.concat(vim.fn.readfile(path), "\n"))
    end)
    if ok and type(manifest) == "table" then
      local command = vim.tbl_get(manifest, "tools", "csharpier", "commands", 1)
      local version = vim.tbl_get(manifest, "tools", "csharpier", "version")
      if type(command) == "string" and type(version) == "string" then
        local dir = vim.fs.dirname(path)
        local root = vim.fs.basename(dir) == ".config" and vim.fs.dirname(dir) or dir
        local args = { "tool", "run", command }
        if not version:match("^0%.") then
          vim.list_extend(args, modern_args)
        end
        return {
          command = "dotnet",
          args = args,
          cwd = function()
            return root
          end,
        }
      end
      if manifest.isRoot then
        break
      end
    end
  end

  return { command = "csharpier", args = modern_args }
end

return {
  {
    "stevearc/conform.nvim",
    opts = {
      formatters_by_ft = {
        javascript = { "oxfmt" },
        javascriptreact = { "oxfmt" },
        typescript = { "oxfmt" },
        typescriptreact = { "oxfmt" },
      },
      formatters = {
        csharpier = csharpier,
        oxfmt = {
          require_cwd = true,
        },
      },
    },
  },
}
