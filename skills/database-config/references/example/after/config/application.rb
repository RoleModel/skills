require_relative 'boot'

require 'rails/all'

require_relative '../lib/env_value'
Bundler.require(*Rails.groups)

module WidgetShop
  class Application < Rails::Application
    config.load_defaults 8.1
  end
end
