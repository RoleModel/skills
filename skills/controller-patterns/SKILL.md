---
name: controller-patterns
description: RoleModel's Rails controller shapes — the standard controller, a child resource, a view of a parent, and a state change — with authorization, strong params, redirects, modals and routes. Use before writing, reviewing or reshaping any controller or adding a route, and when the user says things like "add a controller for", "add a route for", "add an action to", "add a button that archives/approves/toggles", "review this controller", or "this controller is getting messy".
metadata:
  triggers: "rails controller, new controller, controller action, custom action, member action, routes.rb, nested resource, shallow routes, before_action, set_ method, authorize!, authorized_scope, policy_scope, params.expect, strong params, redirect_to, notice, unprocessable_content, state change, toggle, archive, bulk action, refactor controller, review controller"
---

# Controller Patterns

> [!IMPORTANT]
> A controller should look exactly like one of the shapes below. Strict conformance is the point: when every controller matches, anything unusual stands out to the next reader. If an action doesn't fit a shape, the model or form object isn't finished. Fix that, not the controller.

Examples use ActionPolicy. For Pundit apps, see Gotchas.

## The Standard Controller

```ruby
class WidgetsController < ApplicationController
  before_action :set_widget, except: %i[index new create]

  def index
    authorize!
    @widgets = authorized_scope(Widget.all)
  end

  def new
    @widget = authorize! Widget.new
    render layout: 'modal'
  end

  def edit
    render layout: 'modal'
  end

  def create
    @widget = authorize! Widget.new(widget_params)

    if @widget.save
      redirect_to @widget, notice: 'Successfully Created Widget'
    else
      render :new, layout: 'modal', status: :unprocessable_content
    end
  end

  def update
    if @widget.update(widget_params)
      redirect_back_or_to @widget, notice: 'Successfully Updated Widget'
    else
      render :edit, layout: 'modal', status: :unprocessable_content
    end
  end

  def destroy
    @widget.destroy
    redirect_to widgets_path, notice: 'Successfully Deleted Widget'
  end

  private

  def set_widget
    @widget = authorize! Widget.find(params[:id])
  end

  def widget_params
    params.expect(widget: %i[name description])
  end
end
```

`ApplicationController` declares `verify_authorized`. Drop `layout: 'modal'` for an action that isn't opened in a modal (see `turbo-modals`), and omit an action the resource doesn't have. Never write an empty action: `edit` above exists only for its layout.

## Child Resource Controller

The controller is named for the child. The parent and child setters use exactly inverted conditions, so only one runs per action and a deviation shows when skimming. Keep the full `index new create` conditions even when the controller doesn't define all three yet.

Nest the route with `shallow: true`. Only `index`, `new` and `create` carry the parent's id; member actions find the child by its own id, which is why the setters split there. Forms and links for an existing child take the child alone (`simple_form_for @line_item`, `edit_line_item_path(@line_item)`); only a new child needs the parent (`simple_form_for [@order, @line_item]`).

```ruby
# routes: resources :orders { resources :line_items, shallow: true }
class LineItemsController < ApplicationController
  before_action :set_order, only: %i[index new create]
  before_action :set_line_item, except: %i[index new create]

  def index
    authorize!
    @line_items = authorized_scope(@order.line_items)
  end

  def new
    @line_item = authorize! @order.line_items.new
    render layout: 'modal'
  end

  def create
    @line_item = authorize! @order.line_items.new(line_item_params)

    if @line_item.save
      redirect_back_or_to order_line_items_path(@order), notice: 'Successfully Created Line Item'
    else
      render :new, layout: 'modal', status: :unprocessable_content
    end
  end

  private

  # Never authorize the parent of a child resource; authorize the child.
  def set_order
    @order = Order.find(params[:order_id])
  end

  def set_line_item
    @line_item = authorize! LineItem.find(params[:id])
  end

  def line_item_params
    params.expect(line_item: %i[quantity product_id])
  end
end
```

Nesting the route doesn't put the controller in a module: a nested resource gets the plain controller for its model. Use a module (`scope module: :orders`) only when the plain controller already serves a different page for that action. A child nested under two or more parents uses a route concern and `resource_for`; load `polymorphic-parent-resources`.

## A View of the Parent

A singular resource that shows or edits a slice of its parent (`resource :shipping` under an order) has the parent as its record. Its one setter loads **and authorizes** the parent, and the rule comes from the action (`show?`, `edit?`). An edit modal like this saves through the parent's own `update`, so it has no `update` of its own.

```ruby
# routes: resources :orders { resource :shipping, only: :edit }
class ShippingsController < ApplicationController
  before_action :set_order

  def edit
    render layout: 'modal'
  end

  private

  def set_order
    @order = authorize! Order.find(params[:order_id])
  end
end
```

A concern that needs the record declares its own `before_action` and is included right after the setter, because filters run in the order they're declared. An action never calls a setup method directly.

## State Changes

Archiving, approving, toggling or setting a status gets a singular resource under its parent: `create` to enter the state, `destroy` to leave it, or `edit`/`update` when the change takes input. It never gets a member action. Each transition has its own rule on the parent's policy, so the setter only loads the parent and each action authorizes with `to:`. This is the one shape where `to:` is normal.

```ruby
# routes: resources :widgets { scope(module: :widgets) { resource :archive, only: %i[create destroy] } }
module Widgets
  class ArchivesController < ApplicationController
    before_action :set_widget

    def create
      authorize!(@widget, to: :archive?).archive
      redirect_back_or_to @widget, notice: 'Successfully Archived Widget'
    end

    def destroy
      authorize!(@widget, to: :unarchive?).unarchive
      redirect_back_or_to @widget, notice: 'Successfully Restored Widget'
    end

    private

    def set_widget
      @widget = Widget.find(params[:widget_id])
    end
  end
end
```

## Rules

- **Authorization:** exactly one `authorize!` per action, on the line that loads the record: in `set_*`, or in `new`/`create` on the built record. `index` calls bare `authorize!` and loads through `authorized_scope`. Let the action name the rule; state changes are the only exception.
- **Responses:** `index`, `show`, `new` and `edit` render their own template, never `render partial:`. `create`/`update`/`destroy` redirect on success with a `notice:` or `alert:` and no explicit status; use `redirect_back_or_to` when the page that opened the modal is where the user should land. A failed save re-renders `new`/`edit` with `status: :unprocessable_content`. Use `save`/`update` in a conditional, never `save!`/`update!` with a rescue.
- **Turbo:** no Turbo Stream responses for CRUD. A redirect to the same page morphs in place. A lazily loaded part of a page is a `turbo_frame_tag` whose `src` points at its own resource's `index` or `show`, not a controller or action of its own.
- **No custom actions.** Every page is a resource, and a tab of a parent's page is a nested resource. A bulk change is one standard action over selected ids (`destroy` on a singular resource taking `widget_ids[]`), not a per-record action plus a `*_all` route.
- **Shape:** order actions `index`, `show`, `new`, `edit`, `create`, `update`, `destroy`, then `private`. One or two `set_*` hooks. Each action assigns exactly one instance variable, besides the parent a nested controller loads; a page that needs more has a presenter.
- **Strong params** live in `<resource>_params` with `params.expect`, passed straight into `new`/`update`. Never pick values out by key or rename keys: a form field's name maps to a writer on the model or form object. When an action does something unusual, reshape the model (a virtual attribute, a writer, a form object), not the controller.
- **Forms** infer their URL from their record. Writing `url:` means the form changes a different record than it's built on: find that record and its RESTful action instead.
- **Routes:** nested `resources` are `shallow: true`; a singular `resource` under a parent stays nested. Never use `controller:` in routes; use `module:`. URLs don't matter, helper names do: `order_shipping_path`, not `shipping_order_path`.

## Reshaping an Existing Controller

1. Write failing specs for the unauthorized paths first.
2. Move every custom action into a resource controller in one of the shapes above. Ask before leaving one behind.
3. Make nested `resources` shallow, and point member forms and links at the child alone.
4. Rename the old route helpers at every caller in `app` and `spec`.
5. Read each new controller against these shapes before running specs. A difference is either a bug or a question to raise in the PR.

## Gotchas

- **Pundit apps:** `authorize!` becomes `authorize` (index passes the class, `authorize Widget`), `authorized_scope` becomes `policy_scope`, `to: :archive?` becomes a second argument, and `verify_authorized` is an `after_action`.
- **`params.expect` needs double brackets for `has_many` nested attributes:** `line_items_attributes: [%i[id quantity _destroy]]`. The single-bracket form silently drops every nested record under `expect`, though it works under `permit`. A `has_one` takes single brackets.
- **Bare `authorize!` infers the policy from the controller name**, one more reason to name a nested controller after the model it lists.
