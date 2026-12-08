return {
  {
    "neovim/nvim-lspconfig",
    opts = function(_, opts)
      local handlers = vim.tbl_get(opts, "servers", "omnisharp", "handlers")
      if not handlers then
        return
      end

      handlers["textDocument/publishDiagnostics"] = function(err, diagnostics, ctx)
        if vim.fn.bufloaded(vim.uri_to_fname(diagnostics.uri)) == 1 then
          vim.lsp.diagnostic.on_publish_diagnostics(err, diagnostics, ctx)
        end
      end
    end,
  },
}
